# Macro Playground

Internal test page for the backend's clinical macro suggestion API. Type a doctor's
input (symptoms, diagnosis, vitals) and see exactly what the engine returns: red flags,
extracted concepts, ranked macros with their medicines, disqualified macros and the raw
JSON.

> Internal test tool. Suggestions come from the macro workbook and are not clinical advice.

It calls three backend routes, all with the signed-in doctor's token:

| Route | Body / query | Response |
|---|---|---|
| `POST /api/v1/enc/macros/suggest` | encrypted | encrypted |
| `GET /api/v1/enc/macros/:macro_id` | none | encrypted |
| `GET /api/v1/enc/concepts/autocomplete?q=` | plain `q` | encrypted |

## Setup

```bash
npm install
cp .env.example .env.local   # set NEXT_PUBLIC_API_ENDPOINT and NEXT_PUBLIC_SECRET_KEY
npm run dev                  # http://localhost:3000
```

`NEXT_PUBLIC_SECRET_KEY` is the backend's `ENCRYPTION_KEY`, the same value SAASPanel uses
for that backend.

## Sign-in

Sign in with a **doctor** account: mobile number and password, the same login as
SAASPanel. Staff accounts are refused.

The page first looks the number up (`GET /staff/enc/checkPass`, no token) to find the
doctor's clinic, then signs in to it (`POST /staff/enc/login` with that `ClinicID`). The
login needs the clinic: without it the backend matches nobody and answers 404 "User not
found". A number with a doctor account at several clinics gets a clinic picker. If the
backend asks for them, the page then runs the same extra steps as SAASPanel before it
keeps the token:

- **Phone not verified yet:** a code is sent by SMS / WhatsApp (`POST /staff/enc/contactValidate`).
  "Send a new code" signs in again, which sends a fresh one.
- **Two-factor sign-in:** a code from the authenticator app or a backup code
  (`POST /mfa/enc/mfaLogin/:DoctorID`, which returns the token the page then uses).

The token is kept in this browser's localStorage only and dropped when it expires. The
bar at the top shows who is signed in, with a Sign out button. A 401 from any call (an
expired or revoked token) signs out and goes back to the login screen.

## Preset scenarios

Each button fills the form and runs it. They are the manual test cases:

| Preset | Input | Expect |
|---|---|---|
| Alias match | diagnosis `viral fever` | ACUTE VIRAL FEBRILE ILLNESS (MACRO_0001) first, EXACT diagnosis match |
| Red flag | `high fever + bleeding`, temp 40.5 | Bleeding EMERGENCY / REFER on top, plus TEMP_C > 40; AVFI and 10 others disqualified by VITAL_EXCLUDE TEMP_C > 38 |
| Exclude | `fever, cough, ear pain` | MACRO_0001 disqualified: EXCLUDE EVD_0012 |
| Negation | `fever, cough, no ear pain` | MACRO_0001 back in suggestions |
| Age gate (25) / (50) | `big toe pain, swollen joints` | GOUT disqualified (AGE_GATE) at 25, suggested at 50 |
| Duration pending | `fever` | no red flags; pending: Fever > 7 Days |
| Duration known | `fever`, symptoms duration 10 | Fever > 7 Days fires; TONSILITIS first, ACUTE VIRAL FEBRILE ILLNESS drops out |

## Symptoms and disease duration

Diagnosis and Symptoms each have a "Duration (days)" field. The API has no field for this:
it reads a duration only from the text ("fever x 3 days", which reaches only the clause it is
in) or from a structured concept's `duration_days`. Writing the duration into the diagnosis
text also breaks the diagnosis match ("viral fever 10 days" no longer matches the alias).

So when a duration is typed, Run makes two calls:

1. The form as typed, to find the concepts in the text.
2. The same request, plus each found concept as a structured concept carrying the duration.
   Symptoms concepts take the symptoms duration and diagnosis concepts the disease duration
   (the larger, if a concept is in both).

Left as the first call read them: a duration already written in the text, ABSENT concepts,
past history (h/o), and concepts you added as structured rows. The "Durations" panel above the
results lists what happened to each concept; the raw JSON shows both calls.

## Vitals and advice

Each suggestion card shows how the patient's vitals scored against the macro's Vital_Rules: rows met (their weight is the "vitals" part of the score) and REQUIRED rows not met or not given. A vital EXCLUDE puts the macro under Disqualified as `VITAL_EXCLUDE`. Below the medications, the card shows Plan_Advice_Followup as written: the advice lines, follow-up days and "return early if". The macro drawer shows the same advice. Where the workbook says "same as N", the page names the macro the advice came from.

A "Vitals" panel lists each vital you entered and every workbook threshold it crosses (RED_FLAG / EXCLUDE / REQUIRED / SUPPORT), with the macros behind each. Workbook V1.1 has vital red flags only for TEMP_C > 40, and no SpO2 rules at all; the panel says so. With only vitals entered (no symptom or diagnosis matched), suggestions are ranked on vital rules alone and the page says so.

A backend from before vital scoring and advice (QA until it is deployed) leaves these fields out, and the page says so in their place.

## Local stand-in backend

`npm run stub` starts a local stand-in on port 2101. It mounts the real controller and the
real encryption middleware from a backend checkout. It does not use a database. Its fake
sign-in accepts these accounts and only the tokens it issued:

| Mobile | Password | Account | What happens |
|---|---|---|---|
| 9000000001 | doctor123 | doctor | signed in |
| 9000000002 | staff123 | staff | refused: doctors only |
| 9000000003 | doctor123 | doctor, phone not verified | OTP step, code `123456` |
| 9000000004 | doctor123 | doctor with MFA | MFA step, code `654321` |
| 9000000005 | doctor123 | doctor at two clinics | clinic picker |

Like the backend, the stub's login matches nobody without a `ClinicID`.

```bash
BACKEND_DIR=../Backend-service-sessions npm run stub
# .env.local: NEXT_PUBLIC_API_ENDPOINT=http://localhost:2101
npm run dev
```

## Scripts

`npm run dev`, `npm run build`, `npm run lint`, `npm run typecheck`, `npm run test:run`.

The page never changes clinical data: blank doses show as "—", drug names are shown as
sent, and red flags and suggestions keep the server's order.
