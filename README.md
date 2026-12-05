# CIS 3339 Data Platform – Group 28

A full-stack web app (MEVN stack) that a nonprofit uses to manage its **clients**, **events**
and **services**, with a dashboard of event attendance and clients by ZIP code.

| Part     | Technology                                         | Folder                     |
| -------- | -------------------------------------------------- | -------------------------- |
| Frontend | Vue 3 (Composition API), Vue Router, Pinia, Vite, Tailwind | `CIS3339_Group28/frontend` |
| Backend  | Node.js, Express, Mongoose, JWT, bcrypt            | `CIS3339_Group28/backend`  |
| Database | MongoDB (MongoDB Atlas)                            | –                          |

## Login accounts

| Username | Password | Role   | What it can do                     |
| -------- | -------- | ------ | ---------------------------------- |
| `admin`  | `admin`  | editor | View, add, edit and delete         |
| `user`   | `user`   | viewer | View only (edit buttons disabled)  |

Both accounts are created by the seed script (step 3 below).

---

## How to deploy

### Prerequisites

- [Node.js](https://nodejs.org/) 18 or newer (includes `npm`)
- A MongoDB database. We use a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster;
  a local MongoDB server works too.
- Git

### 1. Get the code

```bash
git clone https://github.com/Nelabhar/Group28-CIS3339-Project.git
cd Group28-CIS3339-Project/CIS3339_Group28
```

### 2. Set up the database (MongoDB Atlas)

> **Graders:** skip this step. Our `.env` files (submitted on Canvas) already point to our
> Atlas database, which has the accounts and sample data loaded.

1. Create a free **M0** cluster in MongoDB Atlas.
2. **Database Access** → add a database user with a username and password.
3. **Network Access** → *Add IP Address* → **Allow access from anywhere** (`0.0.0.0/0`), so
   the app can connect from any computer.
4. **Database → Connect → Drivers** → copy the connection string. Replace `<password>` with
   your database user's password, and add a database name after `.mongodb.net/`, e.g.
   `mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/cis3339?retryWrites=true&w=majority`

### 3. Backend

```bash
cd backend
npm install
```

Create the environment file: copy `.env.example` to `.env` and fill in the values
(or use the `.env` file from Canvas).

| Variable     | Meaning                                                                  |
| ------------ | ------------------------------------------------------------------------ |
| `MONGO_URL`  | MongoDB connection string from step 2                                    |
| `PORT`       | Port for the API, e.g. `3000`                                            |
| `ORG_ID`     | 24-character id of the organization this app instance belongs to        |
| `JWT_SECRET` | Any long random string; used to sign login tokens                        |

Load the organization, the two login accounts and sample data into the database:

```bash
npm run seed
```

This is safe to run more than once. Use `npm run seed -- --reset` to delete this org's
services, clients and events and reload the sample data.

Start the API:

```bash
npm start        # or: npm run dev   (restarts automatically when files change)
```

You should see `Server listening on port 3000` and `Database connection Success!`.
Leave this terminal open.

### 4. Frontend

Open a **second terminal**:

```bash
cd CIS3339_Group28/frontend
npm install
```

Copy `.env.example` to `.env` (or use the `.env` file from Canvas). It contains one setting:

```
VITE_ROOT_API=http://localhost:3000
```

The port must match `PORT` in `backend/.env`.

Start the website:

```bash
npm run dev
```

Open the URL it prints (usually **http://localhost:5173**) and log in with `admin` / `admin`
or `user` / `user`.

### 5. Production build (optional)

```bash
cd CIS3339_Group28/frontend
npm run build    # creates the static site in frontend/dist
npm run serve    # preview the production build locally
```

To host the app online, deploy the `backend` folder to a Node host (for example Render or
Railway) with the same four environment variables, using `npm install` as the build command
and `npm start` as the start command. Then deploy `frontend/dist` to a static host (for
example Netlify or Vercel), with `VITE_ROOT_API` set to the backend's public URL **before**
running `npm run build`.

---

## Project structure

```
CIS3339_Group28/
├── backend/
│   ├── app.js              # Express server: connects to MongoDB, mounts the routes
│   ├── seed.js             # creates the org, admin/user accounts and sample data
│   ├── auth/               # JWT check for protected API routes
│   ├── models/models.js    # Mongoose schemas: org, users, clients, events, services
│   ├── routes/             # API endpoints for each collection
│   └── .env.example
└── frontend/
    ├── src/
    │   ├── views/          # pages (dashboard, forms, search, details, login)
    │   ├── components/     # bar and donut charts
    │   ├── api/api.js      # all calls to the backend (axios)
    │   ├── store/          # Pinia store for the logged-in user
    │   └── router/         # page routes
    └── .env.example
```

## Troubleshooting

| Problem                                             | Fix                                                                                       |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `Mongo Connection Error` / seed can't connect       | Check `MONGO_URL` and the password; in Atlas, allow your IP under **Network Access**.      |
| Login says **Invalid username**                     | Run `npm run seed` in `backend`, and make sure `ORG_ID` is the same value it was seeded with. |
| Header shows *Dataplatform* instead of the org name | The backend isn't running, or `VITE_ROOT_API` points to the wrong port.                   |
| Changed `frontend/.env` but nothing happened        | Stop and restart `npm run dev`; Vite reads `.env` only at startup.                        |
| `Port 3000 is already in use`                       | Change `PORT` in `backend/.env` and `VITE_ROOT_API` in `frontend/.env` to match.          |

## Sprint notes

- **Sprint 2:** frontend migrated from the Options API to the Composition API. See
  [`CIS3339_Group28/SPRINT2-MIGRATION.md`](CIS3339_Group28/SPRINT2-MIGRATION.md).
- **Sprint 3:** backend integration: seed script, login accounts, `.env` examples, this guide.

`.env` files are **not** committed to this repository because they contain the database
password. They are submitted separately on Canvas.
