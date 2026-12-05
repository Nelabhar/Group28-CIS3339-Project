require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const morgan = require('morgan');
const cors = require('cors');
const { notFound, handleError } = require('./middleware/errors');

const app = express();
const allowedOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';

app.use(cors({ origin: (origin, done) => done(null, origin === allowedOrigin) }));
app.use(express.json());
app.use(morgan('dev'));

app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'ok', db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
});

app.use('/clients', require('./routes/clients'));
app.use('/events', require('./routes/events'));
app.use('/org', require('./routes/org'));
app.use('/services', require('./routes/services'));
app.use('/users', require('./routes/users'));

app.use(notFound);
app.use(handleError);

if (require.main === module) {
  const port = process.env.PORT || 3000;
  mongoose.set('strictQuery', false);
  mongoose.connect(process.env.MONGO_URL).then(() => {
    console.log('Database connection Success!');
    app.listen(port, () => console.log(`Server listening on port ${port}`));
  }).catch(err => {
    console.error('Mongo Connection Error:', err.name);
    process.exitCode = 1;
  });
}

module.exports = app;
