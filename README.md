# Concert tickets: an ObjectsGrid demo

A small React app with [ObjectsGrid](https://objectsgrid.com/) as its whole backend. Anyone sees a concert and its
seat map; people sign in with Google to reserve seats and cancel them. ObjectsGrid makes sure a seat is sold once
and the concert never takes more people than it holds, even when two people click the same seat at the same moment.

There is no server of your own: the page talks to ObjectsGrid directly, and ObjectsGrid's access policy decides what
each visitor may do.

| What | How |
|---|---|
| The concert and its hall | An [Event](https://objectsgrid.com/docs/objects/event/) with `maximumAttendeeCapacity` 40, held at a [Place](https://objectsgrid.com/docs/objects/place/) |
| A booking | A [Reservation](https://objectsgrid.com/docs/objects/reservation/) of the Event, one Ticket per seat (`ticketedSeat`: section, row, number) |
| Visitors | The account's public API key, limited to this app's origin |
| Signing in | Google's ID token, exchanged for an ObjectsGrid access token: no client secret anywhere |
| Who may do what | Eight rules added to the account's [ABAC policy](https://objectsgrid.com/docs/guides/access-control/) (`scripts/policy.rego`) |
| A seat taken twice | Refused by ObjectsGrid with `409 SEAT_TAKEN`; a full concert with `409 EVENT_FULL` |

## Run it

You need Node.js 20 or later.

### 1. A Google client

In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), create an **OAuth client ID** of
type **Web application**, and add `http://localhost:5173` and `http://localhost` to its **Authorized JavaScript
origins**. Copy its client id. It has a secret too: this app never uses it.

### 2. An ObjectsGrid account, set up for the app

```bash
npm install
npm run setup -- --google-client-id <your client id>.apps.googleusercontent.com
```

`--access-point US` keeps the data in the US instead of the EU. The first run creates an Organization Account
without signing in, and then, each run:

1. adds your Google client to the account's `identityProviders`, so it may sign people in;
2. adds the app's rules to the account's access policy, or replaces them when `scripts/policy.rego` changed;
3. limits the public API key to `http://localhost:5173` (add others with `--origin`) and 20,000 requests a month;
4. creates the hall and the concert, once;
5. writes `.env.local`, the app's settings.

The account's API keys and the link that makes you its administrator are in `.objectsgrid-admin.json`. The script
never prints them, and `.gitignore` keeps both files out of git. Keep that file: ObjectsGrid shows the keys only
once. To become the account's administrator, open the `bindingUrl` it holds and sign in with Google.

### 3. Start it

```bash
npm run dev
```

Open http://localhost:5173. Try it in two windows, signed in as two people: pick the same seat in both and click
**Reserve** in each. One gets it; the other is told the seat was just taken, and its map refreshes.

## How it works

`src/api.js` is everything the app asks ObjectsGrid:

- **The concert** is `GET /events/{id}`, and the taken seats are `GET /reservations` filtered by the concert and not
  cancelled. Visitors send the public API key. Lists follow writes by a second or two; the app looks again every
  five seconds.
- **Sign-in** posts Google's ID token to `POST /oauth2/token` (token exchange, with the Organization Account as
  `client_id` and a nonce). The person's User Account is created on their first sign-in. The access token's `sub` is
  its id: `GET /useraccounts/{id}` gives its Person, whom their Reservations are for.
- **Staying signed in.** The access token lasts an hour. A minute before it ends, the app trades the refresh token for
  a new pair (`POST /oauth2/token`, `grant_type=refresh_token`), and does so again if ObjectsGrid answers
  `UNAUTHENTICATED` anyway. Each refresh token works once, so requests made at the same moment wait for one renewal,
  and the app keeps the new pair. A refused refresh token (`invalid_grant`: after 100 days, or the account's
  `refreshTokenLifetimeHours`) ends the sign-in, and the app asks the person to sign in again.
- **Reserving** is `POST /reservations` with one Ticket per seat. **Cancelling** is `PATCH /reservations/{id}` with
  `reservationStatus` ReservationCancelled, which frees the seats at once.

The policy rules (`scripts/policy.rego`) let everyone read the Event, the Place and the Reservations, hide who holds a
seat from everyone but them, and let people who signed in create Reservations and change or cancel their own.

## Limits of a demo

- The tokens are kept in the tab's `sessionStorage`, so a reload stays signed in and closing the tab signs out.
  Script injected into the page could read them: a real app keeps its pages free of third-party script it doesn't
  trust, or holds the refresh token on a server of its own.
- Any signed-in person could name someone else's Person as `underName`: the policy can't compare it with the
  signer's Person. A real app would set it on a server, or check it in a webhook.
- The hall's layout is in the code (`App.jsx`): rows A to E, eight seats each.

Built for the blog post
[A Ticketing App With No Backend Code](https://objectsgrid.com/blog/ticketing-app-no-backend-code/).
