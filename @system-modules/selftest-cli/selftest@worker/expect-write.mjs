// @DOC ß.selftest.expectWrite contract: true passes through; a returned string, Error or typed object fails with that cause and the given identifiers in the message, and an unprintable value still yields a message.
import assert from "node:assert/strict";

class FakeId {
    toString() {
        return "0193a1b2c3d4";
    }
}

export default async function () {
    const expect = ß.selftest.expectWrite;
    assert.equal(expect(true, "fixture save"), true);

    const failure = (result, details) => {
        try {
            expect(result, "transport fixture save", details);
        } catch (e) {
            return e;
        }
        assert.fail("a non-true result must throw: " + String(result));
    };

    const text = failure("rally_points.0.phone: invalid international phone number", { _id: new FakeId(), phone: "+36301000001" });
    assert.equal(text.message, "transport fixture save failed: rally_points.0.phone: invalid international phone number [_id=0193a1b2c3d4, phone=+36301000001]");
    assert.equal(text.cause, "rally_points.0.phone: invalid international phone number", "the returned value is the cause");

    const typed = failure({ reason: "conflict", message: "revision moved", expectedRev: 3, observedRev: 4 });
    assert.match(typed.message, /^transport fixture save failed: conflict: revision moved \{.*"observedRev":4\}$/);

    assert.match(failure(Object.assign(new Error("duplicate key"), { reason: "exists" })).message, /failed: exists: duplicate key$/);
    assert.match(failure(undefined).message, /failed: returned undefined$/, "a missing return names itself");
    assert.match(failure(false).message, /failed: returned false$/);

    const refuse = () => {
        throw new Error("hostile");
    };
    const hostile = new Proxy({}, { get: refuse, ownKeys: refuse });
    assert.match(failure(hostile, hostile).message, /failed: returned an unprintable object \[details unprintable\]$/, "formatting never throws in place of the assertion");
    assert.ok(failure("x".repeat(2000)).message.length < 700, "the message is bounded");
}
