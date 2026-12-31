/**
 * MusicController manages background music playback during game sessions.
 *
 * Features:
 * - Sequential playlist with automatic track advancement
 * - Preloads next track for seamless transitions
 * - Reacts to musicEnabled policy changes
 * - Silent while the phone app is not on the screen
 * - Isolated error handling (failed tracks are skipped)
 * - Proper cleanup on teardown
 */

import { assetUrl } from "@/lib/asset-url";
import { appBuild } from "@/lib/site-origin";
import { TRACKS } from "@/lib/tracks";

/** The tracks that this player can hear: the phone app has not all of them. */
export const HEARD_TRACKS = appBuild()
  ? TRACKS.filter((track) => track.inApp)
  : TRACKS;

const PLAYLIST = HEARD_TRACKS.map((track) => assetUrl(`/${track.file}`));

const MUSIC_VOLUME = 0.3;

export class MusicController {
  private currentAudio: HTMLAudioElement | null = null;
  private nextAudio: HTMLAudioElement | null = null;
  private currentIndex: number;
  /** The music is wanted. While the page is hidden, nothing sounds all the same. */
  private isPlaying = false;
  private isHidden = false;
  private isTornDown = false;

  /**
   * Ref to musicEnabled for async callbacks (avoids stale closures).
   * This should be the same ref from the SoundProvider.
   */
  private musicEnabledRef: { current: boolean };

  constructor(musicEnabledRef: { current: boolean }) {
    this.musicEnabledRef = musicEnabledRef;
    // Randomize starting track - playlist cycles sequentially from here
    this.currentIndex = Math.floor(Math.random() * PLAYLIST.length);
  }

  /**
   * Start playing music if enabled.
   * Call this when the game screen mounts.
   */
  start(): void {
    if (this.isTornDown) return;
    if (!this.musicEnabledRef.current) return;

    this.isPlaying = true;
    this.playCurrentTrack();
  }

  /**
   * Called when musicEnabled policy changes.
   * Pauses immediately if disabled, resumes if enabled.
   */
  onPolicyChange(enabled: boolean): void {
    if (this.isTornDown) return;

    if (!enabled) {
      this.pause();
    } else if (!this.isPlaying) {
      this.isPlaying = true;
      this.playCurrentTrack();
    }
  }

  /**
   * Pause music playback.
   */
  pause(): void {
    this.isPlaying = false;
    if (this.currentAudio) {
      this.currentAudio.pause();
    }
  }

  /**
   * Resume music playback if it was paused.
   */
  resume(): void {
    if (this.isTornDown) return;
    if (!this.musicEnabledRef.current) return;

    this.isPlaying = true;
    if (this.currentAudio?.paused) {
      this.playAudio(this.currentAudio, () => {
        // Audio play failed (likely autoplay policy), skip to next
        this.advanceTrack();
      });
    } else if (!this.currentAudio) {
      this.playCurrentTrack();
    }
  }

  /**
   * Silent while hidden. When shown again, music that is wanted goes on at the
   * same place.
   */
  setHidden(hidden: boolean): void {
    this.isHidden = hidden;
    if (!this.currentAudio) return;
    if (hidden) {
      this.currentAudio.pause();
    } else if (this.isPlaying) {
      this.playAudio(this.currentAudio, () => {
        // Blocked: the music switch can start it again.
        this.pause();
      });
    }
  }

  /**
   * Clean up all audio elements and stop playback.
   * Call this when leaving the game screen.
   */
  teardown(): void {
    this.isTornDown = true;
    this.isPlaying = false;

    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = "";
      this.currentAudio.onended = null;
      this.currentAudio.onerror = null;
      this.currentAudio = null;
    }

    if (this.nextAudio) {
      this.nextAudio.src = "";
      this.nextAudio.onended = null;
      this.nextAudio.onerror = null;
      this.nextAudio = null;
    }
  }

  private playCurrentTrack(): void {
    if (this.isTornDown) return;
    if (!this.isPlaying) return;

    const trackUrl = PLAYLIST[this.currentIndex];
    this.currentAudio = this.createAudioElement(trackUrl);

    this.currentAudio.onended = () => {
      this.advanceTrack();
    };

    this.currentAudio.onerror = () => {
      // Failed to load track, skip to next
      console.warn(`Music: Failed to load track ${trackUrl}, skipping`);
      this.advanceTrack();
    };

    this.playAudio(this.currentAudio, () => {
      // Autoplay blocked - this is expected before user interaction
      // The track will start when user interacts with the page
      // We keep isPlaying=true so we can retry later
    });

    // Preload next track
    this.preloadNextTrack();
  }

  private preloadNextTrack(): void {
    if (this.isTornDown) return;

    const nextIndex = (this.currentIndex + 1) % PLAYLIST.length;
    const nextUrl = PLAYLIST[nextIndex];

    this.nextAudio = this.createAudioElement(nextUrl);
    // Just preload, don't play yet
    this.nextAudio.preload = "auto";
  }

  private advanceTrack(): void {
    if (this.isTornDown) return;
    if (!this.isPlaying) return;
    if (!this.musicEnabledRef.current) {
      this.pause();
      return;
    }

    // Clean up current
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = "";
      this.currentAudio.onended = null;
      this.currentAudio.onerror = null;
    }

    // Advance index
    this.currentIndex = (this.currentIndex + 1) % PLAYLIST.length;

    // Use preloaded audio if available
    if (this.nextAudio) {
      this.currentAudio = this.nextAudio;
      this.nextAudio = null;

      this.currentAudio.onended = () => {
        this.advanceTrack();
      };

      this.currentAudio.onerror = () => {
        console.warn(
          `Music: Failed to play track ${PLAYLIST[this.currentIndex]}, skipping`,
        );
        this.advanceTrack();
      };

      this.playAudio(this.currentAudio, () => {
        // Autoplay blocked — do NOT call advanceTrack() here, as it would
        // create an infinite microtask loop (every track will also be blocked).
        // Instead, pause and let onPolicyChange/resume retry later.
        this.pause();
      });

      // Preload the next one
      this.preloadNextTrack();
    } else {
      // No preloaded audio, create new
      this.playCurrentTrack();
    }
  }

  /** Each start of a sound goes through here. */
  private playAudio(audio: HTMLAudioElement, onBlocked: () => void): void {
    if (this.isHidden) return;
    audio.play().catch((error: unknown) => {
      // pause() came before the sound began. That is no block.
      if (error instanceof DOMException && error.name === "AbortError") return;
      onBlocked();
    });
  }

  private createAudioElement(src: string): HTMLAudioElement {
    const audio = new Audio(src);
    audio.volume = MUSIC_VOLUME;
    audio.preload = "auto";
    return audio;
  }
}
