export interface PlanFailureBody { status: number; error?: string; errors?: { id?: string; field?: string; path?: string; code: string }[] }
