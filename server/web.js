import express from 'express';

const port = Number(process.env.WEB_PORT || 8080);
const app = express();

app.disable('x-powered-by');
app.use((req, res, next) => {
  if (req.path === '/' || req.path === '/index.html' || req.path === '/sw.js') {
    res.set('Cache-Control', 'no-cache');
  }
  next();
});
app.use(express.static(process.cwd(), {
  extensions: ['html'],
  index: 'index.html',
}));

app.listen(port, () => {
  console.log(`Endo-Warrior web app listening on http://localhost:${port}`);
});
