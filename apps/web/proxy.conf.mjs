// The API's port: `task dev:web` sets API_PORT; `task web:dev` leaves it unset.
const target = `http://localhost:${process.env.API_PORT ?? 8000}`;

export default {
  '/v1': { target, secure: false },
  '/livez': { target, secure: false },
};
