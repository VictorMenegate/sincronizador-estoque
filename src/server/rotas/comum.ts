import { z } from 'zod'

export const idZ = z.coerce.number().int().positive()
export const qtdZ = z.number().int().min(0).max(1_000_000)
export const pctZ = z.number().int().min(0).max(100)
