# Design: telling paired PCs about a person's new PC

Status: partly accepted by the lead (see "Decisions"), not built. For the lead and the security reviewer. Builds on CONTRACT §2.3, H1 (a), H1d and R3-1.

## The gap

When a person adds a PC by same-person pairing, only the two PCs in that pairing learn of each other. Nobody else hears of
it, so the `pending` state and Activate never occur, and the new PC can't reach the person's existing contacts. A related
gap: a person key holder can only revoke a PC it knows about.

The names used below: **H** holds person P's key, **N** is P's new PC, **S** is another PC of P, and **Q** is a PC of another
person that is paired with H.

## Rules

1. **The certificate is the membership statement.** The root already signs N's `InstanceCert`. No new signed type is needed
   for "N belongs to P". Any PC of P may pass that certificate on; it can't change it.
2. **Every receiver stores N as `pending`** through the store's existing `accept_cert`, which checks it against P's pinned root,
   P's tombstones, retired epochs, the block and a suspension. Nothing is admitted until that PC's owner presses Activate.
   This holds for P's own PCs as well.
3. **An introduction never replaces anything.** It can't change a pinned root, a held device's keys or its state. A conflict is
   refused and logged. Only a new SAS does those things (H1d).
4. **P's status goes first.** The receiver applies the newest PersonStatus before it looks at the certificates, so a revoked PC
   can't come back.
5. **An unpair is remembered.** If Q's owner unpairs N or dismisses it while it's pending, Q keeps a local mark for (P, N) and
   ignores later introductions of it. A new SAS pairing clears the mark.

## Direction 1: Q and S learn about N

- Session method `person.devices`: `{ devices: [{ cert, addrs }] }`, sent by a PC of P about P's PCs only. The answer has the
  receiver's own list, so it also works when only one of the two PCs can reach the other.
- It's sent when the peer hasn't taken the current list, tracked the way `announced` tracks status, certificate and addresses.
- `addrs` aren't signed. They're filtered to private addresses, and a wrong one only makes the handshake fail, because the
  handshake is bound to N's key.
- Limits: 32 PCs per person and 16 addresses each. More is refused whole.
- The receiver emits `federation.peerPending`, and the row appears in `GET …/peers` with `status: "pending"`.

## Direction 2: N learns about Q

N has never compared words with Q's owner, so N has no pinned root for Q's person. This needs a new trust decision:

- H signs an **Introduction** with P's root: `{ personId, forPersonId, forRootPub, label, seq, ts }`, a new signed type in S1 with
  its own vectors. It's only for persons H itself pinned by a SAS and hasn't blocked.
- N accepts it only from its own person's root. It pins Q's person **only if N has no root for that person**, and stores Q's PCs
  as `pending`. N's owner activates them.
- A PC that isn't the key holder can't introduce anybody, because it can't sign.

Both sides have to activate before a session exists. Until then each one's handshakes are refused, as for any pending PC.

## What activating means for grants

Grants belong to a person, with an optional `peerInstance`. An activated N therefore gets every person-wide grant P has on
that PC. The Activate confirmation should list those grants. This is the inheritance H1 (a) was about, and why Activate is a
separate, human-only step.

## What this does and doesn't protect against

- A stolen S, without the key: it can pass on real certificates, but can't invent a PC or a person.
- A stolen H: it can mint a PC and introduce it. That was already so. Every receiver still has to activate it, and Block works.
- Privacy: P's contacts learn how many PCs P has, and their names. They already learn the ids of revoked ones.

## Questions to decide

1. Should N be announced to **other persons** automatically, or only after P's owner chooses "Tell my contacts" on H?
   I recommend asking, because of the privacy point. P's own PCs would always be told.
2. Is Direction 2 wanted in the first beta? Without it, N pairs with each contact by SAS, which works today. I recommend
   building Direction 1 between P's own PCs first, because it also lets a restored key holder revoke every PC of P.
3. Is it acceptable to pin a new person's root on the signed word of one's own key holder, or must every root come from a SAS?

## Decisions (the lead, December 21st, 2026)

1. Other persons hear about a new PC only when P's owner chooses "Tell my contacts". P's own PCs learn automatically, each as
   `pending` until Activate.
2. Direction 2 isn't in the beta. Only the introduction between a person's own PCs is built.
3. When Direction 2 is built later, the default is that every new person is confirmed by comparing words. The reviewer weighs
   in before that.

## Contract changes if accepted

The `person.devices` method, the `Introduction` type (S1, Voice Core), the `federation.peerPending` event, and the dismissed mark
(a store migration). The admin routes stay as they are. All of it has to be in before the first beta, because peers refuse
unknown fields and methods.
