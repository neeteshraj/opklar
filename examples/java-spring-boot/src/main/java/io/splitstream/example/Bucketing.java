package io.splitstream.example;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

public final class Bucketing {
  private Bucketing() {}

  /** MurmurHash3_x86_32 with seed 0, over UTF-8. The result is unsigned. */
  public static long murmur3(String text) {
    byte[] data = text.getBytes(StandardCharsets.UTF_8);
    ByteBuffer blocks = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
    int h = 0;
    while (blocks.remaining() >= 4) {
      h = Integer.rotateLeft(h ^ mix(blocks.getInt()), 13) * 5 + 0xe6546b64;
    }
    int k = 0;
    for (int i = data.length - 1; i >= blocks.position(); i--) {
      k = (k << 8) | (data[i] & 0xff);
    }
    h ^= mix(k);
    h ^= data.length;
    h = (h ^ (h >>> 16)) * 0x85ebca6b;
    h = (h ^ (h >>> 13)) * 0xc2b2ae35;
    return Integer.toUnsignedLong(h ^ (h >>> 16));
  }

  private static int mix(int k) {
    return Integer.rotateLeft(k * 0xcc9e2d51, 15) * 0x1b873593;
  }

  /** Stable bucket 0..9999. For a 50/50 test: below 5000 is control. */
  public static int bucket(String experimentId, String entityId) {
    return (int) (murmur3(experimentId + ":" + entityId) % 10_000);
  }
}
