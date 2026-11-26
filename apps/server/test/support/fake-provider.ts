import { buildFakeProviderModule, createFakeProviderState, resetFakeProviderState } from "../../src/environments/providers/fake";

/**
 * The provider every sandbox environment is opened through in tests. Nothing is created anywhere: `acquire`
 * returns an id this object made up, `exec` answers whatever `answer` was set to, and `released`/`destroyed`
 * record what the service did so a test can assert the lifecycle rather than the implementation.
 *
 * `capabilities` is mutable so one test can ask what a provider with `reusableLeases: true` does without a
 * second fake, which is the whole point of a declared capability model. `resume` is present unconditionally
 * here — unlike the registered fake, which declares `reusableLeases: false` and therefore must not have it —
 * because a suite flips the declaration and watches the service start and stop calling it.
 *
 * **`Object.assign(state, …)`, never `{ ...state, … }`.** The module's closures read `state`; a spread hands the
 * caller a copy, so `ctx.fakeProvider.probeOk = false`, `.validateErrors = [...]`, `.failAcquire = …`,
 * `.partialLeaseId = …` and `.capabilities.reusableLeases = …` would all steer nothing. Arrays survive a spread
 * (the reference is shared), which is exactly what makes the bug quiet: half the assertions keep working.
 */
export function createFakeProvider() {
  const state = createFakeProviderState();
  const module = buildFakeProviderModule(state, { resumable: true });
  return Object.assign(state, {
    module,
    reset(): void {
      resetFakeProviderState(state);
    },
  });
}

export type FakeProvider = ReturnType<typeof createFakeProvider>;
