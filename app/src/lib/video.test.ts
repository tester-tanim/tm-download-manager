import { describe, expect, it } from "vitest";
import { defaultVideo, PLAYLIST_CHOICES, splitChoices } from "./video.ts";

describe("the quality a video window starts with", () => {
  const { video } = splitChoices(PLAYLIST_CHOICES);

  it("is the best one no taller than the preferred height", () => {
    expect(defaultVideo(video, 0)?.id).toBe("best");
    expect(defaultVideo(video, 2160)?.id).toBe("v2160");
    expect(defaultVideo(video, 720)?.id).toBe("v720");
    expect(defaultVideo(video, 900)?.id).toBe("v720");
  });

  it("is the lowest one when all are taller", () => {
    expect(defaultVideo(video, 240)?.id).toBe("v360");
  });
});
