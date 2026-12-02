import assert from "node:assert/strict";
import test from "node:test";

// The first-run state reads this computer's storage when it is loaded and writes to it
// later, so each case loads its own copy of the module over a storage of its own, which
// stays in place until the next case replaces it.
let copies = 0;
async function firstRunOver(storage) {
  globalThis.window = { localStorage: storage };
  return await import(`../../src/lib/firstRun.ts?copy=${++copies}`);
}

function memoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
    items,
  };
}

// What the window knows when it decides whether to start the tour.
const samplesOnScreen = { accountsReady: true, hasSamples: true, busy: false };

test("the tour starts over the sample mail, without waiting for a mailbox of one's own", async () => {
  const { shouldStartTour } = await firstRunOver(memoryStorage());
  const waiting = { phase: "waiting", ...samplesOnScreen };
  assert.equal(shouldStartTour(waiting), true);
  assert.equal(shouldStartTour({ ...waiting, hasSamples: false }), false);
});

test("the tour waits for the mailbox to be in front of the newcomer", async () => {
  const { shouldStartTour } = await firstRunOver(memoryStorage());
  const ready = { phase: "waiting", ...samplesOnScreen };
  // The "add a mailbox" dialog (or settings) is open on top.
  assert.equal(shouldStartTour({ ...ready, busy: true }), false);
  // The mailboxes are still loading.
  assert.equal(shouldStartTour({ ...ready, accountsReady: false }), false);
  // Before the welcome, during the tour and after it.
  for (const phase of ["intro", "tour", "done"]) {
    assert.equal(shouldStartTour({ ...ready, phase }), false, phase);
  }
});

test("the welcome opens the tour directly over the sample inbox", async () => {
  const storage = memoryStorage();
  const { useFirstRun, shouldStartTour } = await firstRunOver(storage);
  const window = (busy) => ({ ...useFirstRun.getState(), ...samplesOnScreen, busy });

  assert.equal(useFirstRun.getState().phase, "intro");
  assert.equal(shouldStartTour(window(false)), false);

  useFirstRun.getState().finishIntro();
  assert.equal(useFirstRun.getState().phase, "waiting");
  assert.equal(storage.items.get("waftmail.firstRun.intro"), "1");
  assert.equal(shouldStartTour(window(true)), false);
  assert.equal(shouldStartTour(window(false)), true);
  useFirstRun.getState().startTour();
  assert.equal(useFirstRun.getState().phase, "tour");
  assert.equal(shouldStartTour(window(false)), false);

  await useFirstRun.getState().finishTour();
  assert.equal(useFirstRun.getState().phase, "done");
  assert.equal(storage.items.get("waftmail.firstRun.tour"), "1");
});

test("a later launch still shows the tour to someone who has only seen the welcome", async () => {
  const storage = memoryStorage({ "waftmail.firstRun.intro": "1" });
  const { useFirstRun, shouldStartTour } = await firstRunOver(storage);
  assert.equal(useFirstRun.getState().phase, "waiting");
  assert.equal(shouldStartTour({ ...useFirstRun.getState(), ...samplesOnScreen }), true);
});

test("the tour is shown once: adding a mailbox afterwards does not bring it back", async () => {
  const storage = memoryStorage({ "waftmail.firstRun.intro": "1", "waftmail.firstRun.tour": "1" });
  const { useFirstRun, shouldStartTour } = await firstRunOver(storage);
  assert.equal(useFirstRun.getState().phase, "done");
  assert.equal(shouldStartTour({ ...useFirstRun.getState(), ...samplesOnScreen }), false);
  // Asking for it from the command palette still works.
  useFirstRun.getState().replayTour();
  assert.equal(useFirstRun.getState().phase, "tour");
});

test("interrupted cleanup can be retried in the tour or on the next launch", async () => {
  const storage = memoryStorage();
  const { useFirstRun } = await firstRunOver(storage);
  useFirstRun.getState().replayTour();
  await assert.rejects(useFirstRun.getState().finishTour(async () => { throw Error("busy"); }), /busy/);
  assert.equal(useFirstRun.getState().phase, "tour");
  const reopened = await firstRunOver(storage);
  assert.equal(reopened.useFirstRun.getState().phase, "done");
  await useFirstRun.getState().finishTour(async () => {});
  assert.equal(useFirstRun.getState().phase, "done");
});

test("without working storage neither the welcome nor the tour is shown", async () => {
  const broken = {
    getItem() {
      throw new Error("storage is unavailable");
    },
    setItem() {
      throw new Error("storage is unavailable");
    },
    removeItem() {},
  };
  const { useFirstRun, shouldStartTour } = await firstRunOver(broken);
  assert.equal(useFirstRun.getState().phase, "done");
  assert.equal(shouldStartTour({ ...useFirstRun.getState(), ...samplesOnScreen }), false);
});
