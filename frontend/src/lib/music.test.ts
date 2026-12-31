import { afterAll, beforeEach, describe, expect, test } from "bun:test";

process.env.BASE_URL ??= "/";
const { MusicController } = await import("./music");

/** A sound as the browser has it: pause() rejects a play() that has not begun. */
class FakeAudio {
  static all: FakeAudio[] = [];
  paused = true;
  volume = 1;
  preload = "";
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private stopStart: ((error: Error) => void) | null = null;

  constructor(public src: string) {
    FakeAudio.all.push(this);
  }
  play(): Promise<void> {
    this.paused = false;
    return new Promise((resolve, reject) => {
      this.stopStart = reject;
      setTimeout(resolve, 5);
    });
  }
  pause(): void {
    this.paused = true;
    this.stopStart?.(new DOMException("interrupted by pause()", "AbortError"));
  }
}

const realAudio = globalThis.Audio;
globalThis.Audio = FakeAudio as unknown as typeof Audio;
afterAll(() => {
  globalThis.Audio = realAudio;
});
beforeEach(() => {
  FakeAudio.all = [];
});

const sounding = () => FakeAudio.all.filter((audio) => !audio.paused);
const begun = () => Bun.sleep(10);

describe("music while the app is off the screen", () => {
  test("stops, and the same song goes on after", async () => {
    const music = new MusicController({ current: true });
    music.resume();
    await begun();
    const [song] = sounding();
    expect(song).toBeDefined();

    music.setHidden(true);
    expect(sounding()).toEqual([]);
    music.setHidden(false);
    await begun();
    expect(sounding()).toEqual([song]);
  });

  test("goes on also when the song had not begun yet", async () => {
    const music = new MusicController({ current: true });
    music.resume();
    const [song] = sounding();
    music.setHidden(true);
    await begun();
    music.setHidden(false);
    music.setHidden(true);
    await begun();
    music.setHidden(false);
    await begun();
    expect(sounding()).toEqual([song]);
  });

  test("stays off when the player turned it off", async () => {
    const enabled = { current: true };
    const music = new MusicController(enabled);
    music.resume();
    await begun();
    enabled.current = false;
    music.onPolicyChange(false);

    music.setHidden(true);
    music.setHidden(false);
    await begun();
    expect(sounding()).toEqual([]);
  });

  test('stays silent behind the "waiting for players" window', async () => {
    const music = new MusicController({ current: true });
    music.resume();
    await begun();
    music.pause();

    music.setHidden(true);
    music.setHidden(false);
    await begun();
    expect(sounding()).toEqual([]);
  });

  test("a game that starts while hidden is silent until the app is back", async () => {
    const music = new MusicController({ current: true });
    music.setHidden(true);
    music.resume();
    await begun();
    expect(sounding()).toEqual([]);

    music.setHidden(false);
    await begun();
    expect(sounding()).toHaveLength(1);
  });

  test("a game that was left does not sound again", async () => {
    const music = new MusicController({ current: true });
    music.resume();
    await begun();
    music.setHidden(true);
    music.teardown();
    music.setHidden(false);
    await begun();
    expect(sounding()).toEqual([]);
  });
});
