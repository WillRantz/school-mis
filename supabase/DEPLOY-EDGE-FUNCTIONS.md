# Deploy the four ArborMIS Edge Functions

This project already contains the four function source folders. The Supabase dashboard currently showing only **Smart Responder** means the ArborMIS functions have not yet been deployed to the Supabase project.

## One-time setup

1. Install the Supabase CLI: https://supabase.com/docs/guides/cli
2. Open a terminal in a local clone of this repository.
3. Run:

```sh
supabase login
supabase link --project-ref uxmutidvfvrubzbmidnf
```

4. In the Supabase Dashboard, open **Project Settings → API** and confirm the project URL and API keys are configured. Do not put a secret/service-role key in the website or commit it to GitHub. The deployed functions read Supabase's server-side environment variables.

## Deploy all four functions

Run these commands from the repository root:

```sh
supabase functions deploy username-login --no-verify-jwt
supabase functions deploy admin-create-account --no-verify-jwt
supabase functions deploy admin-list-accounts --no-verify-jwt
supabase functions deploy admin-reset-account --no-verify-jwt
```

The `--no-verify-jwt` setting is intentional: each function performs its own authentication checks, and the username login endpoint must accept a request before the user has signed in.

## Required function secrets

The functions use Supabase's built-in `SUPABASE_URL` and support the project's publishable/anon key plus server-side secret/service-role key environment variables. In current Supabase projects, the built-in server-side variables are normally available automatically. If the function logs say a key is missing, add the appropriate key in **Edge Functions → Secrets**. Never share the secret key in chat, place it in `index.html`, or commit it to GitHub.

## Confirm deployment

In **Edge Functions**, all four names should appear:
- `username-login`
- `admin-create-account`
- `admin-list-accounts`
- `admin-reset-account`

Do not delete or change **Smart Responder**; it is a separate function.

## Important

Deploying these functions does not publish website changes. The live GitHub Pages site remains unchanged until the website branch is reviewed and deliberately merged/published. After deployment, test username/password login before using account-management features.
