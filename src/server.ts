import express from 'express';
import cors from 'cors';
import path from 'node:path';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(cors());
app.use(express.static(path.resolve(__dirname, '..', 'public')));

app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Servidor escuchando en http://localhost:${PORT}`);
});
