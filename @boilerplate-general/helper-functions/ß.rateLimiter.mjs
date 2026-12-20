// @DOC Token-bucket rate limiter — caps request rate per owner

/* @DOC

### `ß.rateLimiter({ burst, ratePerSec })`

Token-bucket limiter for defense-in-depth against runaway clients.
Per-owner instance (one limiter per socket / per session / per route)
caps how fast messages can arrive — a misbehaving client reconnecting
in a tight loop, a stale tab firing `init_session` 50×/s, a stuck
retry loop.

#### Usage

```javascript
const rl = ß.rateLimiter({ burst: 20, ratePerSec: 5 });

socket.on("fox:message", (data, ack) => {
    if (!rl.allow()) return ack({ error: "rate limit exceeded" });
    // … handle normally
});
```

#### Semantics

`burst` tokens are available immediately. Tokens refill at `ratePerSec`
per second, capped at `burst`. Each `allow()` call consumes one token
and returns `true`; when drained it returns `false` until enough time
has passed for a token to refill.

#### API

| Method | Description |
|--------|-------------|
| `rl.allow()` | Consume one token. Returns `true` if allowed, `false` if exhausted |
| `rl.tokens()` | Current token count (debug/metrics) |

*/

// ß.rateLimiter.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default function rateLimiter({ burst = 20, ratePerSec = 5 } = {}) {
    let tokens = burst;
    let lastRefill = Date.now();

    const refill = () => {
        const now = Date.now();
        const elapsedSec = (now - lastRefill) / 1000;
        if (elapsedSec > 0) {
            tokens = Math.min(burst, tokens + elapsedSec * ratePerSec);
            lastRefill = now;
        }
    };

    return {
        allow() {
            refill();
            if (tokens >= 1) {
                tokens -= 1;
                return true;
            }
            return false;
        },
        tokens() {
            refill();
            return tokens;
        },
    };
}
