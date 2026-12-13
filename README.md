# Forest Green

Forest Green is a Melbourne band website. The public pages are static. `/admin` is where shows and gallery photos are edited.

## Admin sign-in

`/admin` asks for a password only. The page signs in to Amplify Gen 3 Auth as one fixed admin user. The email identifier defaults to `admin@forestgreen.com.au`. A production build can set `AMPLIFY_ADMIN_EMAIL` to a different address. The build inlines that address next to `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`. It is an account identifier, not a password.

The password is never written into the repo or the frontend bundle. Amplify Gen 3 still issues a JWT for the signed-in user. Postgres row level security is unchanged: `anon` can read shows and gallery rows, and only `authenticated` can write them. Public sign-up stays off.

Create that admin user once. The CLI prompts for the password (at least 10 characters). Do not put the password on the command line:

```bash
aws amplifygen3 backend user create --env production --email admin@forestgreen.com.au --email-verified
```

Then open `/admin` and enter that password. The password form on that page can change it afterwards.

## Local development

```bash
npm install
npm start
```

The local server is http://localhost:3000/admin. Without the Amplify variables it checks the password hash in `data/auth.json`. That server does not run on Amplify Hosting.

## Production build

```bash
npm run build
```

Amplify Hosting runs this and publishes `dist/`. `dist/` does not include `data/`, `test/`, `server.js`, or `package.json`.
