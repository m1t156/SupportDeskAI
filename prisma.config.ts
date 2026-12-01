import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const fallbackDatabaseUrl =
  'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? fallbackDatabaseUrl,
  },
});

