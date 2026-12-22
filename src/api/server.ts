import 'dotenv/config';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GroupEventHub } from './events.js';
import { PostgresRepository, type SplitCraftRepository } from './repository.js';
import { createApiRouter } from './routes.js';

export function createApp(
  repo: SplitCraftRepository = new PostgresRepository(),
  hub: GroupEventHub = new GroupEventHub(),
) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(repo, hub));

  const webDist = path.resolve(process.cwd(), 'dist', 'web');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Error interno del servidor';
    res.status(500).json({ error: message });
  });

  return app;
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  /(server|api)\.(ts|js|cjs|mjs)$/.test(process.argv[1]);

if (isDirectRun) {
  const port = Number(process.env.PORT || 3001);
  const app = createApp();
  app.listen(port, () => {
    console.log(`SplitCraft API + Web listening on http://localhost:${port}`);
  });
}
