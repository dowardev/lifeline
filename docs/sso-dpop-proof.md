# The DPoP proof every session request carries

> Contract of the SSO session transport in the LifeLine frontend. This file
> is the durable record of the decisions below: the agent's task notes live
> in `odd/` (not versioned) and must not be the only place where a decision
> is written down.

## The invariant

**Every request that carries a session travels with a DPoP proof signed
over that exact request, and the proof is bound to the same access token
that the `Authorization` header carries.**

Concretely:

- `htm` is the HTTP method of the request, uppercase.
- `htu` is `scheme://host + path` of the request URL, **without the query
  string**. The backend recomputes it as
  `getSchemeAndHttpHost() . getBaseUrl() . getPathInfo()` and compares it
  with a strict `!==`: a proof signed over the full URL, query string
  included, is refused.
- the token handed to the signer is the same token that goes into the
  `Authorization` header. The proof binds it through the `ath` claim, so a
  proof built for one token does not travel with another (a refresh
  produces a new token, and therefore a new proof).
- the guest path — no session, no token — travels without a proof: there is
  nothing to bind.

A request without a proof is answered with `401` and the message
`DPoP proof requerido for this token`.

## Why the proof exists

The SSO binds the access token to the browser's DPoP key (`cnf.jkt` claim).
A token bound to a key can only be presented by whoever holds that key, so
a stolen token is useless on its own. The LifeLine backend refuses a bound
token that arrives without the matching proof.

## Roles come from the service channel, not from the user token

The backend does not resolve the roles of a user with that user's token:
a DPoP-bound token can never be replayed by a server, because the proof
needs the browser-held key. The `dowardev/sso-server` package resolves the
roles over the `client_credentials` service channel instead, and that
channel needs a real credential: `SSO_CLIENT_SECRET` must be set, or the
resolution fails with a configuration error.

## Where it lives

- `front/src/services/apiClient.ts` — signs and attaches the proof.
- `front/tests/unit/apiClientDpopProof.spec.ts` — pins the contract: the
  method, the query-less URI, the same token, and the absence of a proof
  on the guest path.
