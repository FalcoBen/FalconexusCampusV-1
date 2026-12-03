import 'dotenv/config'
import { defineConfig } from 'prisma/config'

const svc = process.env.SERVICE
if (!svc) throw new Error('SERVICE not set')
const url = process.env[`${svc.toUpperCase()}_MIGRATE_URL`]
if (!url) throw new Error(`${svc.toUpperCase()}_MIGRATE_URL not set`)

export default defineConfig({
  schema: `schema/${svc}/schema.prisma`,
  migrations: { path: `migrations/${svc}` },
  datasource: { url },
})
