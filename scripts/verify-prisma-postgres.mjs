import { PrismaClient } from '@prisma/client';
import { readdir } from 'node:fs/promises';

const releaseCheck = process.argv.includes('--vercel-release');
if (releaseCheck && ['development', 'preview'].includes(process.env.VERCEL_ENV)) process.exit(0);

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const db = new PrismaClient();
const tables = [
  'exam_settings', 'exam_questions', 'question_keys', 'exam_attempts',
  'exam_answers', 'exam_events', 'exam_projects',
  'participant_email_allowlist', 'rate_limits', 'exam_retake_archives',
  'admin_accounts', 'admin_sessions', 'admin_submission_batches',
];
const functions = [
  'hit_rate_limit', 'start_attempt', 'attempt_state', 'save_answer',
  'save_answers', 'finalize_and_get_attempt_state', 'grade_essay_attempt',
  'authorize_exam_retake', 'reconcile_expired', 'import_questions',
  'import_fixed_forms', 'normalize_exam_participant_name',
  'replace_participant_email_allowlist_with_names', 'request_admin_submission_batch', 'process_admin_submission_batch', 'record_focus_leave',
];

class DatabaseReadinessError extends Error {}

try {
  const foundTables = await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  const foundFunctions = await db.$queryRaw`SELECT proname FROM pg_proc JOIN pg_namespace n ON n.oid = pronamespace WHERE n.nspname = 'public'`;
  const tableNames = new Set(foundTables.map((row) => row.tablename));
  const functionNames = new Set(foundFunctions.map((row) => row.proname));
  const missing = [
    ...tables.filter((name) => !tableNames.has(name)).map((name) => `table ${name}`),
    ...functions.filter((name) => !functionNames.has(name)).map((name) => `function ${name}`),
  ];
  if (missing.length) throw new DatabaseReadinessError(`Missing: ${missing.join(', ')}`);

  if (releaseCheck) {
    const migrations = await readdir(new URL('../prisma/migrations/', import.meta.url), { withFileTypes: true });
    const appliedRows = await db.$queryRaw`SELECT migration_name FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    const applied = new Set(appliedRows.map(({ migration_name }) => migration_name));
    const pending = migrations.filter((entry) => entry.isDirectory() && !applied.has(entry.name));
    if (pending.length) {
      throw new DatabaseReadinessError(`Apply Prisma migrations: ${pending.map(({ name }) => name).sort().join(', ')}`);
    }
    const [ready] = await db.$queryRaw`SELECT (SELECT count(*) FROM exam_settings) = 1 AS settings,
      EXISTS (SELECT 1 FROM admin_accounts WHERE role = 'owner' AND active) AS owner`;
    if (!ready.settings) throw new DatabaseReadinessError('Expected exactly one exam_settings row.');
    if (!ready.owner) throw new DatabaseReadinessError('An active owner account is required.');
    console.log('Production database is ready.');
  } else {

    const rows = await db.$queryRaw`SELECT
      (SELECT count(*)::int FROM exam_settings) AS settings,
      (SELECT count(*)::int FROM exam_questions) AS questions,
      (SELECT count(*)::int FROM exam_attempts) AS attempts,
      (SELECT count(*)::int FROM exam_answers) AS answers,
      (SELECT count(*)::int FROM participant_email_allowlist) AS participants,
      (SELECT count(*)::int FROM exam_retake_archives) AS retake_archives`;
    const columns = await db.$queryRaw`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'exam_questions' AND column_name = 'bank_order'`;
    if (columns.length !== 1) throw new DatabaseReadinessError('Migration 024 bank_order is missing.');
    if (rows[0].settings !== 1) throw new DatabaseReadinessError('Expected exactly one exam_settings row.');
    console.log(JSON.stringify({ schema: 'ok', counts: rows[0] }, null, 2));
  }
} catch (error) {
  if (releaseCheck && !(error instanceof DatabaseReadinessError)) console.error('Production database verification failed.');
  else console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
