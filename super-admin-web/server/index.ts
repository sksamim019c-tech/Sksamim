import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdminServer } from './app.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const port = Number(process.env.PORT || process.env.ADMIN_PORT || 4100);
const host = process.env.HOST || '0.0.0.0';
const dataDir = process.env.ADMIN_DATA_DIR || path.join(projectRoot, '.data');
const dbPath = process.env.ADMIN_DB_PATH || path.join(dataDir, 'super-admin.db');
const distDir = path.join(projectRoot, 'dist');

const instance = createAdminServer({
  dbPath,
  dataDir,
  distDir,
});

instance.listen(port, host).then(({ url }) => {
  console.log(`DARK MASK AI Super Admin server listening at ${url}`);
});

const shutdown = async () => {
  await instance.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
