This is the backend for the Nexus social media PROJECT. It will also act as a template for all my future projects. 

# Project Name [Vist Here](https://linkhere.com/)


<!-- Add gif of project here: <img src="gifFileSrc.gif" width="100%" />  <br> -->

<!-- PROJECT NAME is a PERN STACK app, give intro here with live link [here](https://link here.com/) -->

## Purpose: 

<!-- explain purpose here -->



## Features

<!-- - Sign up and sign in with JWT authentication
- Browse public enteries in a feed layout etc
- Switch between all public notes and your own notes
- Search, sort, and filter notes by mood and visibility
- add features here -->

## Tech Stack

<!--  Explain tech stack here: 
- Frontend: React, React Scripts
- Backend: Node.js, Express
- Database: PostgreSQL, Prisma ORM
- Auth: JSON Web Tokens
- Styling: Custom CSS with minimalist and clean visual patterns 
 -->

## Project Structure

<!-- Explain project structure here
- `frontend/` - React app and UI
- `backend/` - Express API and Prisma/PostgreSQL schema (`prisma/schema.prisma`) -->


## Local Setup

### Prerequisites

<!-- Explain pre-requisites here
- Node.js 18+ recommended
- MongoDB database, local or Atlas -->

### 1. Clone and install

<!-- 
```bash
git clone https://github.com/githubLink.git
cd project-repo-name
``` -->

### 2. Configure the backend

<!-- Explain how to configure the backend here:
Create `backend/.env` with:

```env
DB_URL=mongodb://127.0.0.1:27017/notesDBCluster
PORT=3000
JWT_SECRET=your-long-secret
```

If you are using MongoDB Atlas, replace `DB_URL` with your Atlas connection string. -->



### 3. Run the backend

<!-- Explain how to run the backend here
```bash
cd backend
npm install
npm start
```

The API will run on `http://localhost:3000`. -->

### 4. Run the frontend

<!-- Explain how to run the front-end here
In a second terminal:

```bash
cd frontend
npm install
npm start
```

If port `3000` is already in use by the backend, accept the CRA prompt to run the frontend on another port such as `3001`.

The frontend talks to the backend through the `/api/v1` proxy in development. -->


## Environment Variables

### Backend

<!-- Explain the env variables
- `DB_URL` - MongoDB connection string
- `PORT` - Server port, defaults to `5000` in code if not provided
- `JWT_SECRET` - Secret used to sign JWTs -->

### Frontend

<!--  Front end env variables

- `REACT_APP_API_URL` - Optional override for the API base URL

If `REACT_APP_API_URL` is not set, the frontend uses `/api/v1`, which works with the Render deployment setup. -->

## API Overview

<!--   api explanation 
The backend API is mounted at `/api/v1`. -->

### Authentication
<!--  Here we explain how the backend apis work for all sections, here is an example: 
- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login` -->

### Health Check

<!--  backend apis 

- `GET /healthz` -->

## Deployment
<!--  Here we explain its deployment and how to deploy, on render:
This repo is set up for a single Render Web Service that serves both the API and the built frontend. -->

### Render setup
<!--  Render setup  explanation, remember in your case it could be any other hosting environment: 
- Service type: **Web Service**
- Build command:

```bash
cd frontend && npm install && npm run build && cd ../backend && npm install
```

- Start command:

```bash
cd backend && npm start
```

- Health check path: `/healthz`

### Required Render environment variables

- `DB_URL`
- `JWT_SECRET`

### MongoDB Atlas

If you deploy with Atlas, make sure the cluster allows connections from Render. During testing, the simplest option is to allow `0.0.0.0/0` in Atlas Network Access, then tighten it later if needed. -->
