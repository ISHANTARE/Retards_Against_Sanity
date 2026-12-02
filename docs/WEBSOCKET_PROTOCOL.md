# Real-Time WebSocket Protocol & State Synchronization
**Document:** `docs/WEBSOCKET_PROTOCOL.md`  
**Purpose:** Strict contract between the authoritative server and all client devices (Desktop TV Host, Mobile Player, Laptop Player).

---

## 1. Connection & Session Handshake

### 1.0 Server Discovery & Free-Tier Health Ping
Prior to initiating WebSocket connection, the client can issue a lightweight HTTP check to handle free-tier cold starts (e.g., Render/Koyeb 15-minute sleep):
- **Request:** `GET /health`
- **Response:** `200 OK` `{ "status": "ok", "activeRooms": 3, "version": "1.0.0" }`
- **Client Behavior on Timeout / Pending:** Display the hamster warm-up animation and auto-retry with exponential backoff (1s, 2s, 4s...) until WebSocket handshake completes.

### 1.1 `CLIENT -> SERVER: JOIN_ROOM`
Triggered when a player enters a room code or scans a QR code.
```typescript
{
  "event": "JOIN_ROOM",
  "payload": {
    "roomCode": "MEME",
    "password": "optional_password_123",
    "playerName": "ChaosKing",
    "avatarId": "avatar_04",
    "isHostScreen": false, // true if TV/Spectator display
    "reconnectToken": "uuid_v4_session_token_if_returning"
  }
}
```

### 1.2 `SERVER -> CLIENT: ROOM_JOINED`
```typescript
{
  "event": "ROOM_JOINED",
  "payload": {
    "playerId": "p_89234",
    "sessionToken": "uuid_v4_session_token",
    "isHost": true,
    "roomSettings": {
      "maxRounds": 15,
      "turnTimerSeconds": 45,
      "defenseTimerSeconds": 60,
      "activeMods": ["DEFENSE_ATTORNEY", "REVERSE_CARD", "PEOPLES_COURT"],
      "selectedDeckIds": ["deck_base_us", "deck_campus_chaos"]
    },
    "gameState": "LOBBY" // LOBBY | IN_PROGRESS | ROUND_END | GAME_OVER
  }
}
```

---

## 2. Round Lifecycle Events

### 2.1 `SERVER -> ALL: ROUND_START`
Dispatched at Phase 1 when a new round begins.
```typescript
{
  "event": "ROUND_START",
  "payload": {
    "roundNumber": 3,
    "totalRounds": 15,
    "judgePlayerId": "p_1002",
    "blackCard": {
      "id": "bc_991",
      "text": "The real reason I got kicked out of the library was _______.",
      "pickCount": 1
    },
    "activePlotTwist": null, // or "LITERAL_INTERPRETATION"
    "activeEventCard": null, // populated if EVENT_CARDS mod is enabled
    "judgeCharacterCard": null, // populated if VILLAIN_MODE / CHARACTER_CARDS enabled
    "powerupsDisabledRoundsLeft": 0
  }
}
```

### 2.2 `SERVER -> INDIVIDUAL_PLAYER: HAND_UPDATE`
Sent to each player individually to maintain hidden cards.
```typescript
{
  "event": "HAND_UPDATE",
  "payload": {
    "whiteCards": [
      { "id": "wc_110", "text": "Uncontrollable crying at 3 AM" },
      { "id": "wc_wild_1", "text": "Blank White Card", "wildType": "BLANK" }
    ],
    "powerUps": [
      {
        "id": "pu_reverse",
        "type": "REVERSE_CARD",
        "group": "CHAOS",
        "name": "The Reverse Card",
        "description": "Force the judge to choose the 2nd place answer."
      }
    ],
    "doubleDownCharges": 1,
    "assignedCharacterCard": null,
    "sideDeckDrawAvailable": true // false if player has 0 points
  }
}
```

### 2.3 `CLIENT -> SERVER: SUBMIT_CARD`
```typescript
{
  "event": "SUBMIT_CARD",
  "payload": {
    "whiteCardIds": ["wc_110"],
    "isDoubleDown": false,
    "doubleDownWhiteCardIds": [],   // Double Down: the second answer's cards (same count as the pick)
    "wildOverrides": [
      { "cardId": "wc_wild_1", "customText": "A suspiciously warm doorknob" }
    ]
  }
}
```

---

## 3. Power-Up & Interception Phase Events

### 3.1 `CLIENT -> SERVER: ACTIVATE_POWERUP`
```typescript
{
  "event": "ACTIVATE_POWERUP",
  "payload": {
    "powerUpId": "pu_steal_answer",
    "targetPlayerId": "p_2004"
  }
}
```

### 3.2 `SERVER -> ALL: POWERUP_TRIGGERED`
Notifies all screens to play animations & SFX (siren, nuke, hook, etc.).
```typescript
{
  "event": "POWERUP_TRIGGERED",
  "payload": {
    "powerUpId": "pu_nuclear_option",
    "activatedByPlayerId": "p_3001",
    "animationCue": "NUCLEAR_MELTDOWN",
    "audioCue": "SFX_SIREN_MELTDOWN"
  }
}
```

### 3.3 `SERVER -> CLIENT: POWERUP_LIMIT_EXCEEDED`
Triggered if player holds 5 power-ups and draws a 6th.
```typescript
{
  "event": "POWERUP_LIMIT_EXCEEDED",
  "payload": {
    "newPowerUp": { "id": "pu_emp", "name": "EMP Jammer" },
    "currentPowerUps": [...] // array of current 5
  }
}
```

### 3.4 `CLIENT -> SERVER: DISCARD_POWERUP`
```typescript
{
  "event": "DISCARD_POWERUP",
  "payload": {
    "discardedPowerUpId": "pu_emp"
  }
}
```

---

## 4. Judging, Objections & Veto Events

### 4.1 `SERVER -> ALL: DEFENSE_ATTORNEY_FINALISTS`
Judge selects top 2 finalists before final verdict.
```typescript
{
  "event": "DEFENSE_ATTORNEY_FINALISTS",
  "payload": {
    "finalistOne": { "submissionId": "sub_1", "playerId": "p_1001", "text": "..." },
    "finalistTwo": { "submissionId": "sub_2", "playerId": "p_2004", "text": "..." },
    "timerSeconds": 60
  }
}
```

### 4.2 `SERVER -> ALL: PEOPLES_COURT_VETO_WINDOW`
```typescript
{
  "event": "PEOPLES_COURT_VETO_WINDOW",
  "payload": {
    "initialWinnerId": "p_1001",
    "windowDurationSeconds": 10,
    "requiredVotes": 3
  }
}
```

### 4.3 `CLIENT -> SERVER: CAST_VETO_VOTE`
```typescript
{
  "event": "CAST_VETO_VOTE",
  "payload": {
    "voteToOverrule": true
  }
}
```

---

## 5. AFK & Reconnection Handling

### 5.1 `CLIENT -> SERVER: TRIGGER_AFK_ACTION`
```typescript
{
  "event": "TRIGGER_AFK_ACTION",
  "payload": {
    "action": "ASSIGN_RANDOM" // or "WAIT_FOR_JUDGE"
  }
}
```

### 5.2 `SERVER -> ALL: PLAYER_RECONNECTED`
```typescript
{
  "event": "PLAYER_RECONNECTED",
  "payload": {
    "playerId": "p_1001",
    "status": "SPECTATING_UNTIL_NEXT_ROUND"
  }
}
```

---

## 6. Side Deck, Hand Cap & Choices (added Dec 2026)

### 6.1 `CLIENT -> SERVER: SIDE_DECK_DRAW`
No payload. Only works with the `SIDE_DECK` mod, once per round, during SUBMISSION, before submitting, and never for the judge. If the room has `sideDeckCostsPoint: true` (the default), it costs 1 point. A refused pull gets `ERROR { code: "SIDE_DECK_UNAVAILABLE" }`.

### 6.2 `SERVER -> INDIVIDUAL_PLAYER: WHITE_CARD_CHOICE`
Sent when pulled white cards don't all fit under the hand cap (hand size + 3).
```typescript
{ "offeredCards": [{ "id": "wc_1", "text": "..." }, { "id": "wc_2", "text": "..." }], "keepCount": 1 }
```

### 6.3 `CLIENT -> SERVER: RESOLVE_WHITE_CHOICE`
```typescript
{ "keepCardIds": ["wc_2"] }   // up to keepCount of the offered cards; the rest are discarded
```
An unanswered choice is settled automatically (the first offered cards are kept) when the player submits or the round ends.

### 6.4 Power-up tray overflow
Unchanged: `POWERUP_LIMIT_EXCEEDED`, answered with `DISCARD_POWERUP` (burn a slotted card to keep the new one, or burn the new one).

### 6.5 `HAND_UPDATE` additions
`sideDeckDrawAvailable` is true only when a pull is allowed right now. `pendingWhiteChoice` and `pendingPowerUp` carry any open choice, so a reconnecting client can show it again.

### 6.6 Other events added in the hardening sprint
- `CLIENT -> SERVER: PLACE_WAGER { wager: 0..2 }`: The Auction, during INTERCEPTION.
- `SERVER -> INDIVIDUAL_PLAYER: XRAY_REVEAL { submissions: [...] }`: the X-Ray Specs result.
- `CLIENT -> SERVER: CHAT_MESSAGE { message }`: the server adds `playerId`, `playerName` and `timestamp`.
- Error codes: `INVALID_PAYLOAD`, `ALREADY_IN_ROOM`, `SESSION_REPLACED`, `JUDGE_NOT_AFK`, `INVALID_CHOICE`.
- Villain Mode: `ROUND_START.judgeCharacterCard` is `null`; the persona is only in the judge's `HAND_UPDATE.assignedCharacterCard`.
- Double Down: `SUBMIT_CARD` takes `doubleDownWhiteCardIds` for the second answer. `CARDS_REVEALED` entries no longer carry `isDoubleDown` (it would link a player's two answers); a doubling player simply has two entries.

---

## 7. Protocol v2: State Sync, Results Pause & Lobby (Dec 2026)

### 7.1 Design
The server stays authoritative and the client stays dumb. **After every state change, every connected player receives a `STATE_SYNC`**: a complete snapshot of the room as *that player* is allowed to see it. Clients render from the latest snapshot and never assemble state from deltas.

The older delta events (`ROUND_START`, `CARDS_REVEALED`, `ROUND_END`, `POWERUP_TRIGGERED`, …) are still sent, but **only as animation and sound cues**. A client that misses one (a reconnect, a sleeping tab) loses nothing, because the next snapshot has the truth.

### 7.2 `SERVER -> INDIVIDUAL_PLAYER: STATE_SYNC`
```typescript
{
  "version": 2,
  "serverTime": 1764650000000,          // server clock (ms), for correcting local clock skew
  "roomCode": "MEME",
  "phase": "SUBMISSION",                // includes the new ROUND_RESULTS phase
  "phaseEndsAt": 1764650045000,         // when the current phase's timer fires (ms), or null
  "round": 3, "totalRounds": 10,
  "hostPlayerId": "p_…", "judgePlayerId": "p_…",
  "settings": { …RoomSettings without password…, "hasPassword": false },
  "players": [ …public Player objects… ],
  "blackCard": { … } | null,
  "activePlotTwist": null, "activeEventCard": null,
  "judgeCharacterCard": null,           // always null in Villain Mode (secret)
  "powerupsDisabledRoundsLeft": 0,
  "submittedPlayerIds": ["p_…"],        // who has submitted (never what)
  "revealedSubmissions": [ { "submissionId": "sub_…", "whiteCards": [ … ] } ] | null,
                                        // from DELIBERATION on, in reveal order, anonymous
  "defenseFinalistIds": ["sub_…", "sub_…"] | null,
  "vetoWindow": { "initialWinnerId": "p_…", "requiredVotes": 2, "votesCast": 1 } | null,
  "lastRoundResult": { …RoundEndPayload… } | null,  // during ROUND_RESULTS
  "finalScores": { …GameOverPayload… } | null,      // during GAME_OVER
  "you": {
    "playerId": "p_…", "isHost": true, "isJudge": false,
    "isSpectating": false, "hasSubmitted": false,
    "hand": { …HandUpdatePayload… }     // your private cards and choices
  }
}
```
`CLIENT -> SERVER: REQUEST_SYNC` (no payload) asks for a fresh snapshot.

### 7.3 Results pause
After a verdict the room enters **`ROUND_RESULTS`** for 6 seconds (`phaseEndsAt` shows when it ends), so the winning card gets its moment. `ROUND_END` is the cue. Then the next round starts, or after the last round, `GAME_OVER`.

### 7.4 Lobby & room actions (client → server)
| Event | Payload | Who / when | Effect |
| :--- | :--- | :--- | :--- |
| `LEAVE_ROOM` | — | anyone | In the lobby you're removed. Mid-game your seat is closed (score stays on the board, your reconnect token stops working). |
| `KICK_PLAYER` | `{ playerId }` | host | Same as leave, for the target. The target gets `ERROR { code: "KICKED" }`. |
| `UPDATE_SETTINGS` | `{ settings: Partial<RoomSettings> }` | host, lobby only | Validated like `CREATE_ROOM`. Changing `selectedDeckIds` reloads the cards. |
| `PLAY_AGAIN` | — | host, after `GAME_OVER` | Back to the lobby with the same connected players. Scores, hands and cards reset. |
| `REQUEST_SYNC` | — | anyone | Sends you a fresh `STATE_SYNC`. |

### 7.5 Public room list (REST)
`GET /api/rooms` → `{ "rooms": [{ "roomCode", "hostName", "playerCount", "maxPlayers", "phase", "activeMods", "hasPassword", "isJoinable" }] }`. Only `PUBLIC` rooms are listed.

### 7.6 Room lifecycle & cleanup
- A **disconnected player keeps their seat** for 60 seconds in the lobby and 15 minutes mid-game (`RECONNECT_TOKEN_TTL_MINUTES`). After that they're removed.
- **Reconnecting mid-round:** back during `SUBMISSION` → you play this round (`PLAYER_RECONNECTED.status: "PLAYING"`). Back later → you watch until the next round (`"SPECTATING_UNTIL_NEXT_ROUND"`); a card you'd already played still counts.
- **The judge keeps the role through a dropped connection.** They have nothing to do until judging, so a refresh, or a phone switching apps, doesn't cost them it, and they always come back as the judge. If they're still gone when judging starts, anyone can resolve it at once with `TRIGGER_AFK_ACTION`, and the 90 s judge timer is the backstop. A judge who *leaves* or is kicked during `SUBMISSION` hands the role on immediately.
- **Host grace period:** a disconnected host keeps the role for 30 s (`HOST_RECONNECT_GRACE_SECONDS`). After that a random connected player becomes host and everyone gets `HOST_CHANGED { previousHostId, newHostId }`. A host who sends `LEAVE_ROOM` hands over immediately.
- **A room nobody is connected to** is closed after 2 minutes, so a host who refreshes the page doesn't lose the room.
- **A finished room (`GAME_OVER`)** is closed 10 minutes after the game ends unless the host starts a new game.

---

## 8. Mods in play (owner rulings D3–D13, Dec 2026)

### 8.1 Reaction windows and NOPE!
- **Targeted power-ups** (Steal Your Answer, Hand Shackle, Cone of Shame) don't take effect immediately. Only the **target** (and the player) get `REACTION_WINDOW` and see `snapshot.reaction`. Nothing reveals who played the card.
- **Public power-ups** (Nuclear Option, EMP, Hand Knockout, Reverse, Rhyme Time) open a window that **everyone** sees.
- **Self-only power-ups** (Double Down, Mulligan, Tinfoil Hat, Black Market Pass, X-Ray) are instant.
- `CLIENT -> SERVER: PLAY_NOPE { reactionId }`. Each NOPE! restarts the 5 s window. An odd number of NOPE!s cancels the card (`POWERUP_CANCELLED`). You can't NOPE! your own card.
- While a window is open, phase timers wait and the judge gets `ERROR { code: "WAIT_FOR_REACTION" }`.
- `snapshot.reaction`: `{ id, powerUpType, role: TARGET | PLAYER | WITNESS, endsAt, cancelled, canNope }`.

### 8.2 New messages
| Event | Payload | When |
| :--- | :--- | :--- |
| `ACCUSE` | `{ playerId }` | The Traitor: during DELIBERATION (`snapshot.you.accusedPlayerId`) |
| `CHOOSE_PROMPT` | `{ blackCardId }` | The Final Boss: the challenger, during the new `PROMPT_CHOICE` phase (`snapshot.promptChoice`) |
| `DEBATE_VERDICT` | `{ submissionId \| null }` | Unhinged Debate: the judge keeps (null) or switches, during the new `DEBATE` phase (`snapshot.debate`) |

`JUDGE_MARK_WORST` is **removed**: Last Man Standing strikes are automatic.

### 8.3 Results and snapshot additions
- `ROUND_END` / `lastRoundResult` gain `traitor { playerId, playerName, caught, votes }` and `strike { playerId, playerName, strikes, eliminated }`.
- Snapshot fields: `rhymeTimeActive`, `finalBoss { bossId, challengerIds }`, `players[].hasCone`, and `players[].handSize` (shown one smaller while Hand Shackled).
- `settings.pointsToWin`: 0 means off.
- With Power-Ups on, every verdict has a 5 s objection pause (`VERDICT_AND_VETO`), so it no longer signals that someone holds a Reverse Card.
- `players[].winStreak`: rounds won in a row. Judging doesn't break a streak; losing a round does. The client uses it for the foil card and the 🔥 badge.

---

## 9. TV / host screen (M8, Dec 2026)

A TV or other shared screen joins with `JOIN_ROOM { roomCode, password?, isHostScreen: true }` (`playerName` may be empty). It is **not a player**: no seat, no hand, never the judge, and it isn't counted anywhere.
- `SERVER -> SCREEN: SCREEN_JOINED { roomCode }`, followed by `TABLE_SYNC`.
- `SERVER -> SCREEN: TABLE_SYNC`: a `TableSnapshot`, sent with every `STATE_SYNC`. It is the snapshot minus `you`, and `reaction` is reduced to `{ powerUpType, endsAt, cancelled }`, sent only for windows everyone may see. A secret Steal never shows up on the TV.
- The screen is in the room's Socket.io room, so it also gets the broadcast cues (`ROUND_START`, `POWERUP_TRIGGERED`, `ROUND_END`, …) for sound and animation.
- Errors: `WRONG_PASSWORD`, `ROOM_NOT_FOUND`. A screen can't create a room or also join as a player (`ALREADY_IN_ROOM`). `LEAVE_ROOM` or disconnecting removes the screen; it rejoins on reconnect.

---

## 10. Abuse limits (M9, Dec 2026)

| Limit | Default | What happens |
| :--- | :--- | :--- |
| Actions per socket | bursts of 30, then 12/s | Extra events are dropped. `ERROR { code: "RATE_LIMITED" }` is sent at most every 2 s. After 120 dropped events in a minute, the socket is disconnected. |
| Rooms created per IP | 15 per 10 minutes (`ROOMS_PER_IP_PER_10_MIN`) | `CREATE_ROOM` gets `ERROR { code: "RATE_LIMITED" }`. |
| Open connections per IP | 60 (`CONNECTIONS_PER_IP`) | `ERROR { code: "TOO_MANY_CONNECTIONS" }`, then a disconnect. |

The IP is read from the header named in `CLIENT_IP_HEADER` (`true-client-ip` on Render, which sits behind Cloudflare), else from the socket address. `X-Forwarded-For` is never trusted, because its first entry is whatever the client sent. The per-IP limits are generous on purpose: households and classrooms share an IP.
