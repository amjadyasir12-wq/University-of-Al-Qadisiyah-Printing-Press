import { createApiApp } from '../server/app.ts';

const app = createApiApp({ attachApiNotFound: true });

export default app;
