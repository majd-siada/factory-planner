import openpyxl,re,collections,statistics as st
import os; f=os.environ['REAL_ORDERS_FILE']
wv=openpyxl.load_workbook(f,data_only=True)
num=lambda v: v if isinstance(v,(int,float)) else 0
D=[]
for n in wv.sheetnames[:43]:
    rows=list(wv[n].iter_rows(values_only=True)); h=rows[3]
    inv=[i for i,v in enumerate(h) if isinstance(v,str) and v.lower().startswith('inv. jeeves')][0]
    plans=[i for i,v in enumerate(h) if isinstance(v,str) and re.match(r'plan\s',v.strip().lower())][:5]  # Mon-Fri
    ords=[i for i,v in enumerate(h) if isinstance(v,str) and v.lower().startswith('ordersum')]
    for r in rows[4:]:
        if not isinstance(r[0],(int,float)) or r[1] is None: continue
        days=[]
        for p in plans:
            e=min(o for o in ords if o>p)
            days.append((num(r[e]),num(r[p]),num(r[e+1])))   # orders, plan, saldo(end of day)
        D.append((n,r[0],r[1],num(r[inv]),days))
print(len(D),'product-weeks')
t=collections.Counter()
excess=[];
for w,i,nm,s0,days in D:
    for d,(o,p,s) in enumerate(days):
        nxt=days[d+1][0] if d+1<len(days) else None
        if p>0:
            t['plan>0']+=1
            if p>=o: t['plan>=same-day orders']+=1
            if nxt is not None:
                t['has-next']+=1
                if p>=o+nxt-0: t['plan>=today+next']+=1
        if o>0 and p==0: t['orders but no plan (served from stock)']+=1
        if s<0: t['negative saldo']+=1
print(dict(t))
# end-of-day saldo vs next day's orders (buffer)
r=[]
for w,i,nm,s0,days in D:
    for d in range(len(days)-1):
        o,p,s=days[d]; nx=days[d+1][0]
        if p>0 and nx>0: r.append(s/nx)
r.sort(); print('after production days: saldo/next-day-orders quantiles',[round(r[int(len(r)*q)],2) for q in (.1,.25,.5,.75,.9)],len(r))
# Fridays / weekend: plan on Fri vs Mon orders of next week not available; look at plan vs (Fri+Sat..)
# batch sizes: plan multiples
for nm_ in ['Sevan Hummus Original 275gx6','HUM Coop org 200g','Sevan Hummus Original 2,5kg','Sevan Vitlök Pressad Färsk 1kgx2']:
    vals=collections.Counter(p for w,i,nm,s0,days in D if nm==nm_ for o,p,s in days if p>0)
    print(nm_,sorted(vals.items())[:14],'min',min(vals))
# production days per week-day
wd=collections.Counter(); 
for w,i,nm,s0,days in D:
    for d,(o,p,s) in enumerate(days):
        if p>0: wd[d]+=1
print('plan>0 by Mon..Fri',[wd[d] for d in range(5)])
# sample timeline: top product, a few weeks
for w,i,nm,s0,days in D:
    if i==194101 and w in('250','303'): print(w,'start',s0,days)
