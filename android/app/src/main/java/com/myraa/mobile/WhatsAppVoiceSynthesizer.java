package com.myraa.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.Uri;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Synthesizes complete neural AI voice audio clips using DARK MASK AI's Gemini TTS engine
 * and encodes the PCM stream into standard AAC (.m4a) audio files (with PCM .wav fallback)
 * compatible with WhatsApp audio sharing and native Android playback.
 */
public final class WhatsAppVoiceSynthesizer {
  private static final int MAX_CACHED_CLIPS = 25;
  private static final int AAC_BITRATE = 48000;
  private static final Pattern URL_PATTERN = Pattern.compile("https?://\\S+");

  public static final class Result {
    public final String fileName;
    public final File file;
    public final Uri contentUri;
    public final String mimeType;
    public final String voiceName;
    public final long durationMs;
    public final String spokenText;

    public Result(
        String fileName,
        File file,
        Uri contentUri,
        String mimeType,
        String voiceName,
        long durationMs,
        String spokenText) {
      this.fileName = fileName;
      this.file = file;
      this.contentUri = contentUri;
      this.mimeType = mimeType;
      this.voiceName = voiceName;
      this.durationMs = durationMs;
      this.spokenText = spokenText;
    }
  }

  private WhatsAppVoiceSynthesizer() {}

  public static String sanitizeForNaturalSpeech(String text) {
    if (text == null) return "";
    String cleaned = URL_PATTERN.matcher(text).replaceAll("");
    cleaned = cleaned.replace("`", "").replace("*", "").replace("#", "");
    cleaned = cleaned.replaceAll("\\s+", " ").trim();
    if (cleaned.length() > 1600) {
      cleaned = cleaned.substring(0, 1600).trim();
    }
    return cleaned;
  }

  public static Result synthesizeVoiceReply(
      Context context,
      SharedPreferences prefs,
      GeminiAccess gemini,
      String replyText,
      String preferredVoiceName) throws Exception {
    if (context == null) throw new IllegalStateException("Android context required.");
    String key = KeyVault.readKey(prefs);
    if (key.isEmpty()) {
      throw new GeminiAccess.Failure("KEY_MISSING", 0, "Add a valid Gemini API key in Settings.");
    }
    String spoken = sanitizeForNaturalSpeech(replyText);
    if (spoken.isEmpty()) {
      spoken = replyText == null ? "" : replyText.trim();
    }
    if (spoken.isEmpty()) {
      throw new GeminiAccess.Failure("TTS_TEXT_EMPTY", 400, "No speech text to synthesize.");
    }

    String voice = (preferredVoiceName != null && preferredVoiceName.matches("[A-Za-z0-9_-]{1,40}"))
      ? preferredVoiceName
      : (prefs != null ? prefs.getString("voiceName", "Aoede") : "Aoede");
    if (voice == null || !voice.matches("[A-Za-z0-9_-]{1,40}")) {
      voice = "Aoede";
    }

    GeminiAccess engine = gemini != null ? gemini : new GeminiAccess();
    GeminiAccess.TtsAudio pcmAudio = engine.synthesizeSpeech(key, spoken, voice, null);
    if (pcmAudio == null || pcmAudio.pcmBytes == null || pcmAudio.pcmBytes.length < 32) {
      throw new GeminiAccess.Failure("EMPTY_TTS_AUDIO", 200, "Gemini TTS returned empty audio.");
    }

    int sampleRate = pcmAudio.sampleRate >= 8000 && pcmAudio.sampleRate <= 96000 ? pcmAudio.sampleRate : 24000;
    long durationMs = Math.max(400L, Math.round((pcmAudio.pcmBytes.length / (2.0 * sampleRate)) * 1000.0));

    File dir = VoiceAudioContentProvider.getAudioDirectory(context);
    pruneOldClips(dir);

    String safeVoiceSlug = voice.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_-]", "");
    if (safeVoiceSlug.isEmpty()) safeVoiceSlug = "voice";
    long ts = System.currentTimeMillis();

    File m4aFile = new File(dir, "wa_voice_" + ts + "_" + safeVoiceSlug + ".m4a");
    try {
      encodePcmToM4a(pcmAudio.pcmBytes, sampleRate, m4aFile);
      if (m4aFile.exists() && m4aFile.length() > 256L) {
        return new Result(
          m4aFile.getName(),
          m4aFile,
          VoiceAudioContentProvider.buildContentUri(m4aFile.getName()),
          "audio/mp4",
          voice,
          durationMs,
          spoken
        );
      }
    } catch (Exception ignored) {
      if (m4aFile.exists()) m4aFile.delete();
    }

    File wavFile = new File(dir, "wa_voice_" + ts + "_" + safeVoiceSlug + ".wav");
    writeWavFile(pcmAudio.pcmBytes, sampleRate, wavFile);
    return new Result(
      wavFile.getName(),
      wavFile,
      VoiceAudioContentProvider.buildContentUri(wavFile.getName()),
      "audio/wav",
      voice,
      durationMs,
      spoken
    );
  }

  private static void encodePcmToM4a(byte[] pcmBytes, int sampleRate, File outputFile) throws IOException {
    MediaFormat format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, 1);
    format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
    format.setInteger(MediaFormat.KEY_BIT_RATE, AAC_BITRATE);
    format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);

    MediaCodec codec = null;
    MediaMuxer muxer = null;
    boolean muxerStarted = false;
    int trackIndex = -1;

    try {
      codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
      codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
      codec.start();

      muxer = new MediaMuxer(outputFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
      MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

      int offset = 0;
      int total = pcmBytes.length - (pcmBytes.length & 1);
      long totalSamplesFed = 0L;
      boolean inputDone = false;
      boolean outputDone = false;

      while (!outputDone) {
        if (!inputDone) {
          int inIdx = codec.dequeueInputBuffer(10000L);
          if (inIdx >= 0) {
            ByteBuffer inBuf = codec.getInputBuffer(inIdx);
            if (inBuf != null) {
              inBuf.clear();
              if (offset >= total) {
                long ptsUs = (totalSamplesFed * 1000000L) / sampleRate;
                codec.queueInputBuffer(inIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                inputDone = true;
              } else {
                int chunk = Math.min(inBuf.remaining(), total - offset);
                chunk -= (chunk & 1);
                if (chunk > 0) {
                  inBuf.put(pcmBytes, offset, chunk);
                  long ptsUs = (totalSamplesFed * 1000000L) / sampleRate;
                  codec.queueInputBuffer(inIdx, 0, chunk, ptsUs, 0);
                  offset += chunk;
                  totalSamplesFed += (chunk / 2L);
                } else {
                  long ptsUs = (totalSamplesFed * 1000000L) / sampleRate;
                  codec.queueInputBuffer(inIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                  inputDone = true;
                }
              }
            }
          }
        }

        int outIdx = codec.dequeueOutputBuffer(info, 10000L);
        if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
          continue;
        } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          if (!muxerStarted) {
            trackIndex = muxer.addTrack(codec.getOutputFormat());
            muxer.start();
            muxerStarted = true;
          }
        } else if (outIdx >= 0) {
          ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
          if (outBuf != null && (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && info.size > 0 && muxerStarted) {
            outBuf.position(info.offset);
            outBuf.limit(info.offset + info.size);
            muxer.writeSampleData(trackIndex, outBuf, info);
          }
          boolean eos = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
          codec.releaseOutputBuffer(outIdx, false);
          if (eos) {
            outputDone = true;
          }
        }
      }
    } finally {
      if (codec != null) {
        try { codec.stop(); } catch (Exception ignored) {}
        try { codec.release(); } catch (Exception ignored) {}
      }
      if (muxer != null) {
        if (muxerStarted) {
          try { muxer.stop(); } catch (Exception ignored) {}
        }
        try { muxer.release(); } catch (Exception ignored) {}
      }
    }
  }

  private static void writeWavFile(byte[] pcmBytes, int sampleRate, File outputFile) throws IOException {
    int totalAudioLen = pcmBytes.length - (pcmBytes.length & 1);
    int totalDataLen = totalAudioLen + 36;
    int channels = 1;
    int bitsPerSample = 16;
    int byteRate = sampleRate * channels * (bitsPerSample / 8);

    byte[] header = new byte[44];
    byte[] riff = "RIFF".getBytes(StandardCharsets.US_ASCII);
    byte[] wave = "WAVE".getBytes(StandardCharsets.US_ASCII);
    byte[] fmt = "fmt ".getBytes(StandardCharsets.US_ASCII);
    byte[] data = "data".getBytes(StandardCharsets.US_ASCII);

    System.arraycopy(riff, 0, header, 0, 4);
    writeIntLE(header, 4, totalDataLen);
    System.arraycopy(wave, 0, header, 8, 4);
    System.arraycopy(fmt, 0, header, 12, 4);
    writeIntLE(header, 16, 16);
    writeShortLE(header, 20, (short) 1);
    writeShortLE(header, 22, (short) channels);
    writeIntLE(header, 24, sampleRate);
    writeIntLE(header, 28, byteRate);
    writeShortLE(header, 32, (short) (channels * (bitsPerSample / 8)));
    writeShortLE(header, 34, (short) bitsPerSample);
    System.arraycopy(data, 0, header, 36, 4);
    writeIntLE(header, 40, totalAudioLen);

    try (FileOutputStream fos = new FileOutputStream(outputFile)) {
      fos.write(header);
      fos.write(pcmBytes, 0, totalAudioLen);
      fos.flush();
    }
  }

  private static void writeIntLE(byte[] buf, int offset, int value) {
    buf[offset] = (byte) (value & 0xff);
    buf[offset + 1] = (byte) ((value >> 8) & 0xff);
    buf[offset + 2] = (byte) ((value >> 16) & 0xff);
    buf[offset + 3] = (byte) ((value >> 24) & 0xff);
  }

  private static void writeShortLE(byte[] buf, int offset, short value) {
    buf[offset] = (byte) (value & 0xff);
    buf[offset + 1] = (byte) ((value >> 8) & 0xff);
  }

  private static void pruneOldClips(File dir) {
    try {
      File[] files = dir.listFiles();
      if (files == null || files.length <= MAX_CACHED_CLIPS) return;
      Arrays.sort(files, new Comparator<File>() {
        @Override
        public int compare(File a, File b) {
          return Long.compare(b.lastModified(), a.lastModified());
        }
      });
      for (int i = MAX_CACHED_CLIPS; i < files.length; i++) {
        files[i].delete();
      }
    } catch (Exception ignored) {}
  }
}
