package com.myraa.mobile;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Safe foreground WhatsApp AccessibilityService for direct in-chat auto-reply.
 * Runs ONLY when the user explicitly enables WhatsApp Auto-Reply, turns on Direct In-Chat Reply,
 * and grants Accessibility Access in Android Settings.
 * Never replies to outgoing messages, historical chat messages opened from the inbox, or while typing/scrolling.
 */
public final class WhatsAppDirectReplyService extends AccessibilityService {
  private static final String WHATSAPP_PKG = "com.whatsapp";
  private static final String WHATSAPP_BIZ_PKG = "com.whatsapp.w4b";

  public static volatile boolean serviceConnected;

  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final Map<String, String> baselineByChat = new ConcurrentHashMap<>();
  private final Runnable trailingScanRunnable = this::inspectActiveWindow;
  private volatile String activeChatKey = "";
  private volatile long lastEventCheckAt = 0L;

  public static boolean isAccessibilityEnabled(Context context) {
    if (context == null) return false;
    try {
      int enabled = Settings.Secure.getInt(context.getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 0);
      if (enabled != 1) return false;
      String flat = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
      if (flat == null || flat.isEmpty()) return false;
      ComponentName cn = new ComponentName(context, WhatsAppDirectReplyService.class);
      return flat.contains(cn.flattenToString())
        || flat.contains(cn.flattenToShortString())
        || flat.contains(context.getPackageName() + "/" + WhatsAppDirectReplyService.class.getName());
    } catch (Exception ignored) {
      return false;
    }
  }

  @Override
  protected void onServiceConnected() {
    super.onServiceConnected();
    serviceConnected = true;
    notifyStateChanged();
  }

  @Override
  public boolean onUnbind(Intent intent) {
    serviceConnected = false;
    notifyStateChanged();
    return super.onUnbind(intent);
  }

  private void notifyStateChanged() {
    try {
      sendBroadcast(new Intent(AutoReplyForegroundService.ACTION_STATE_CHANGED).setPackage(getPackageName()));
    } catch (Exception ignored) {}
  }

  @Override
  public void onAccessibilityEvent(AccessibilityEvent event) {
    if (event == null) return;
    CharSequence pkgCs = event.getPackageName();
    String pkg = pkgCs == null ? "" : pkgCs.toString();
    if (!WHATSAPP_PKG.equals(pkg) && !WHATSAPP_BIZ_PKG.equals(pkg)) return;

    long now = System.currentTimeMillis();
    if ((now - lastEventCheckAt) < 75L && event.getEventType() == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
      mainHandler.removeCallbacks(trailingScanRunnable);
      mainHandler.postDelayed(trailingScanRunnable, 90L);
      return;
    }
    mainHandler.removeCallbacks(trailingScanRunnable);
    lastEventCheckAt = now;
    inspectActiveWindow();
  }

  private void inspectActiveWindow() {
    final SharedPreferences prefs = getSharedPreferences(AutoReplyBrain.PREFS_NAME, MODE_PRIVATE);

    AccessibilityNodeInfo root = getRootInActiveWindow();
    if (root == null) return;

    CharSequence rootPkgCs = root.getPackageName();
    String rootPkg = rootPkgCs == null ? "" : rootPkgCs.toString();
    if (!WHATSAPP_PKG.equals(rootPkg) && !WHATSAPP_BIZ_PKG.equals(rootPkg)) {
      return;
    }

    AutoReplyBrain.PendingVoiceDispatch pendingVoice = AutoReplyBrain.peekPendingVoiceDispatch();
    if (pendingVoice != null && handlePendingVoiceDispatch(prefs, root, rootPkg, pendingVoice)) {
      return;
    }

    if (!prefs.getBoolean("whatsappAutoReplyEnabled", true)
        || !prefs.getBoolean("whatsappDirectReplyEnabled", true)
        || !AutoReplyBrain.isAutoDetectEnabled(prefs)
        || AutoReplyBrain.isAutoReplyPaused(prefs)) {
      return;
    }

    AccessibilityNodeInfo entryNode = findEntryField(root, rootPkg);
    if (entryNode == null || !entryNode.isVisibleToUser()) {
      activeChatKey = "";
      return;
    }

    // Do not interrupt while the user is actively typing a message draft.
    if (hasUserTypedText(entryNode)) return;

    // Do not auto-reply if the user scrolled up to read older chat history.
    if (isScrollBottomVisible(root, rootPkg)) return;

    String chatTitle = WhatsAppAutoReplyService.canonicalSenderName(extractChatTitle(root, rootPkg));
    if (chatTitle.isEmpty()) return;

    boolean isGroup = detectGroupConversation(root, rootPkg);
    if (isGroup && !prefs.getBoolean("whatsappAutoReplyGroups", false)) return;

    Rect entryBounds = new Rect();
    entryNode.getBoundsInScreen(entryBounds);
    Rect rootBounds = new Rect();
    root.getBoundsInScreen(rootBounds);
    int screenWidth = Math.max(rootBounds.width(), getResources().getDisplayMetrics().widthPixels);

    AccessibilityNodeInfo listNode = findMessageList(root, rootPkg);
    if (listNode == null) return;

    int bottomIncomingIdx = findBottomIncomingMessageIndex(listNode, rootPkg, entryBounds.top, screenWidth);
    if (bottomIncomingIdx < 0) return;
    AccessibilityNodeInfo bottomRow = listNode.getChild(bottomIncomingIdx);
    String incomingText = bottomRow == null ? "" : extractRowMessageText(bottomRow, rootPkg);
    if (incomingText == null || incomingText.isEmpty()) return;
    if (AutoReplyBrain.isSystemStatusMessage(chatTitle, incomingText)) return;

    String chatKey = rootPkg + "|" + chatTitle.toLowerCase(Locale.ROOT);
    String normIncoming = AutoReplyBrain.normalizeForDedup(incomingText);
    if (normIncoming.isEmpty()) return;

    // If our own reply just landed as a bubble, skip immediately.
    if (AutoReplyBrain.hasRecentSentEcho(prefs, chatKey, incomingText)) {
      baselineByChat.put(chatKey, normIncoming);
      return;
    }

    // Establish baseline when switching to or first opening a chat so historical messages never trigger replies.
    if (!chatKey.equals(activeChatKey)) {
      activeChatKey = chatKey;
      baselineByChat.put(chatKey, normIncoming);
      if (baselineByChat.size() > 80) baselineByChat.clear();
      return;
    }

    String previousBaseline = baselineByChat.get(chatKey);
    if (normIncoming.equals(previousBaseline)) {
      return;
    }
    baselineByChat.put(chatKey, normIncoming);

    if (AutoReplyBrain.isAutoReplyPaused(prefs) || !AutoReplyBrain.isConversationAllowed(prefs, chatTitle, "")) {
      return;
    }

    final List<String> contextRoles = new ArrayList<>();
    final List<String> contextTexts = new ArrayList<>();
    collectRecentContextTurns(listNode, rootPkg, entryBounds.top, screenWidth, chatTitle, bottomIncomingIdx, contextRoles, contextTexts);

    boolean confirmedNewTurn = previousBaseline != null;
    final AutoReplyBrain.ChatState state = AutoReplyBrain.acquireIncomingSlot(prefs, chatKey, chatKey, incomingText, 0L, confirmedNewTurn);
    if (state == null) return;

    final String finalPkg = rootPkg;
    final String finalChatKey = chatKey;
    final String finalSender = chatTitle;
    final String finalIncoming = incomingText;
    final boolean finalGroup = isGroup;
    final boolean autoSend = prefs.getBoolean("whatsappAutoSend", true);

    try {
      executor.execute(() -> {
        boolean completed = false;
        try {
          if (!prefs.getBoolean("whatsappAutoReplyEnabled", true)
              || !prefs.getBoolean("whatsappDirectReplyEnabled", true)
              || AutoReplyBrain.isAutoReplyPaused(prefs)) {
            return;
          }
          if (!contextRoles.isEmpty()) {
            AutoReplyBrain.syncExternalContextTurns(prefs, finalSender, finalGroup, contextRoles, contextTexts);
          }
          final String reply = AutoReplyBrain.generateSmartReply(this, prefs, state, finalSender, finalIncoming, finalGroup);
          mainHandler.post(() -> dispatchDirectReply(prefs, finalPkg, finalChatKey, finalSender, finalIncoming, reply, autoSend));
          completed = true;
        } catch (Exception error) {
          String msg = error.getMessage() == null ? "Could not generate direct WhatsApp reply." : error.getMessage();
          AutoReplyBrain.recordEvent(this, prefs, finalSender, finalIncoming, "", "failed", msg);
        } finally {
          if (completed) {
            AutoReplyBrain.releaseInFlight(state);
          } else {
            AutoReplyBrain.rollbackAndReleaseInFlight(state);
          }
        }
      });
    } catch (Throwable submitError) {
      AutoReplyBrain.rollbackAndReleaseInFlight(state);
    }
  }

  private void dispatchDirectReply(
      SharedPreferences prefs,
      String expectedPkg,
      String expectedChatKey,
      String sender,
      String incomingText,
      String reply,
      boolean autoSend) {
    try {
      AccessibilityNodeInfo root = getRootInActiveWindow();
      if (root == null) {
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Left WhatsApp chat before reply could be typed.");
        return;
      }
      CharSequence rootPkgCs = root.getPackageName();
      String rootPkg = rootPkgCs == null ? "" : rootPkgCs.toString();
      if (!expectedPkg.equals(rootPkg)) {
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "WhatsApp is no longer in foreground; reply prepared.");
        return;
      }
      String currentTitle = WhatsAppAutoReplyService.canonicalSenderName(extractChatTitle(root, rootPkg));
      String currentKey = rootPkg + "|" + currentTitle.toLowerCase(Locale.ROOT);
      if (!expectedChatKey.equals(currentKey)) {
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Active WhatsApp chat changed before sending; reply prepared.");
        return;
      }

      AccessibilityNodeInfo entry = findEntryField(root, rootPkg);
      if (entry == null || !entry.isVisibleToUser() || hasUserTypedText(entry)) {
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Message input unavailable or user is typing; reply prepared.");
        return;
      }

      baselineByChat.put(expectedChatKey, AutoReplyBrain.normalizeForDedup(reply));
      entry.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
      Bundle args = new Bundle();
      args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, reply);
      boolean setOk = entry.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
      if (!setOk) {
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "failed", "Could not fill WhatsApp message box.");
        return;
      }

      if (!autoSend) {
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Auto-send is off; typed direct reply into open WhatsApp chat.");
        return;
      }

      attemptClickSendWithRetry(prefs, expectedPkg, expectedChatKey, sender, incomingText, reply, 0);
    } catch (Exception e) {
      AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "failed", "Direct chat send error.");
    }
  }

  private void attemptClickSendWithRetry(
      SharedPreferences prefs,
      String expectedPkg,
      String expectedChatKey,
      String sender,
      String incomingText,
      String reply,
      int attempt) {
    final long[] delaysMs = new long[] { 80L, 180L, 320L, 520L };
    if (attempt >= delaysMs.length) {
      AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Typed into WhatsApp chat; Send button unavailable.");
      return;
    }
    mainHandler.postDelayed(() -> {
      try {
        AccessibilityNodeInfo postRoot = getRootInActiveWindow();
        if (postRoot == null) {
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Typed into WhatsApp chat; tap Send manually.");
          return;
        }
        CharSequence rootPkgCs = postRoot.getPackageName();
        String rootPkg = rootPkgCs == null ? "" : rootPkgCs.toString();
        if (!expectedPkg.equals(rootPkg)) {
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Left WhatsApp chat before Send completed.");
          return;
        }
        String currentTitle = WhatsAppAutoReplyService.canonicalSenderName(extractChatTitle(postRoot, rootPkg));
        if (!expectedChatKey.equals(rootPkg + "|" + currentTitle.toLowerCase(Locale.ROOT))) {
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Switched WhatsApp chat before Send completed.");
          return;
        }
        AccessibilityNodeInfo sendBtn = findSendButton(postRoot, expectedPkg);
        AccessibilityNodeInfo target = findClickableSelfOrParent(sendBtn);
        if (target != null && target.isEnabled()) {
          boolean clicked = target.performAction(AccessibilityNodeInfo.ACTION_CLICK);
          if (clicked) {
            AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "sent", "Auto-sent directly inside open WhatsApp chat.");
            return;
          }
        }
        attemptClickSendWithRetry(prefs, expectedPkg, expectedChatKey, sender, incomingText, reply, attempt + 1);
      } catch (Exception ignored) {
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Typed into WhatsApp chat; tap Send manually.");
      }
    }, delaysMs[attempt]);
  }

  private static AccessibilityNodeInfo findClickableSelfOrParent(AccessibilityNodeInfo node) {
    AccessibilityNodeInfo cur = node;
    for (int depth = 0; depth < 3 && cur != null; depth++) {
      if (cur.isClickable() && cur.isVisibleToUser() && cur.isEnabled()) return cur;
      cur = cur.getParent();
    }
    return null;
  }

  private static AccessibilityNodeInfo findFirstByIds(AccessibilityNodeInfo root, String pkg, String idName) {
    AccessibilityNodeInfo primary = findFirstById(root, pkg + ":id/" + idName);
    if (primary != null) return primary;
    if (!WHATSAPP_PKG.equals(pkg)) {
      return findFirstById(root, WHATSAPP_PKG + ":id/" + idName);
    }
    return null;
  }

  private static List<AccessibilityNodeInfo> findNodesByIds(AccessibilityNodeInfo root, String pkg, String idName) {
    if (root == null) return null;
    try {
      List<AccessibilityNodeInfo> primary = root.findAccessibilityNodeInfosByViewId(pkg + ":id/" + idName);
      if (primary != null && !primary.isEmpty()) return primary;
      if (!WHATSAPP_PKG.equals(pkg)) {
        List<AccessibilityNodeInfo> fallback = root.findAccessibilityNodeInfosByViewId(WHATSAPP_PKG + ":id/" + idName);
        if (fallback != null && !fallback.isEmpty()) return fallback;
      }
    } catch (Exception ignored) {}
    return null;
  }

  private static AccessibilityNodeInfo findFirstById(AccessibilityNodeInfo root, String viewId) {
    if (root == null || viewId == null) return null;
    try {
      List<AccessibilityNodeInfo> list = root.findAccessibilityNodeInfosByViewId(viewId);
      if (list != null) {
        for (int i = 0; i < list.size(); i++) {
          AccessibilityNodeInfo node = list.get(i);
          if (node != null && node.isVisibleToUser()) return node;
        }
      }
    } catch (Exception ignored) {}
    return null;
  }

  private AccessibilityNodeInfo findEntryField(AccessibilityNodeInfo root, String pkg) {
    String[] candidateIds = new String[] { "entry", "input_box", "entry_box" };
    for (int i = 0; i < candidateIds.length; i++) {
      AccessibilityNodeInfo byId = findFirstByIds(root, pkg, candidateIds[i]);
      if (byId != null) return byId;
    }
    List<AccessibilityNodeInfo> edits = new ArrayList<>();
    collectNodesByClass(root, "android.widget.EditText", edits);
    int screenHeight = getResources().getDisplayMetrics().heightPixels;
    for (int i = 0; i < edits.size(); i++) {
      AccessibilityNodeInfo ed = edits.get(i);
      if (!ed.isVisibleToUser() || !ed.isEditable()) continue;
      Rect r = new Rect();
      ed.getBoundsInScreen(r);
      if (r.top > screenHeight * 0.40f) return ed;
    }
    return null;
  }

  private static boolean hasUserTypedText(AccessibilityNodeInfo entry) {
    if (entry == null) return false;
    if (Build.VERSION.SDK_INT >= 26 && entry.isShowingHintText()) return false;
    CharSequence text = entry.getText();
    if (text == null) return false;
    String s = text.toString().trim();
    if (s.isEmpty()) return false;
    String lower = s.toLowerCase(Locale.ROOT);
    return !lower.equals("message") && !lower.equals("type a message");
  }

  private static boolean isScrollBottomVisible(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo fab = findFirstByIds(root, pkg, "scroll_bottom");
    if (fab != null && fab.isVisibleToUser()) return true;
    AccessibilityNodeInfo fabAlt = findFirstByIds(root, pkg, "conversation_scroll_bottom");
    return fabAlt != null && fabAlt.isVisibleToUser();
  }

  private String extractChatTitle(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo titleNode = findFirstByIds(root, pkg, "conversation_contact_name");
    if (titleNode != null && titleNode.getText() != null) {
      String direct = titleNode.getText().toString().trim();
      if (!direct.isEmpty()) return direct;
    }
    List<AccessibilityNodeInfo> texts = new ArrayList<>();
    collectNodesByClass(root, "android.widget.TextView", texts);
    int maxHeaderY = Math.round(getResources().getDisplayMetrics().heightPixels * 0.14f);
    for (int i = 0; i < texts.size(); i++) {
      AccessibilityNodeInfo tv = texts.get(i);
      if (!tv.isVisibleToUser() || tv.getText() == null) continue;
      Rect r = new Rect();
      tv.getBoundsInScreen(r);
      if (r.top >= 0 && r.bottom <= maxHeaderY) {
        String candidate = tv.getText().toString().trim();
        if (!candidate.isEmpty() && !candidate.matches("^\\d+$") && !looksLikeTimeOrStatus(candidate)) {
          return candidate;
        }
      }
    }
    return "";
  }

  private static boolean detectGroupConversation(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo statusNode = findFirstByIds(root, pkg, "conversation_contact_status");
    if (statusNode != null && statusNode.getText() != null) {
      String lower = statusNode.getText().toString().trim().toLowerCase(Locale.ROOT);
      if (lower.contains("group info") || lower.contains("participants") || lower.contains(",")) {
        return true;
      }
    }
    List<AccessibilityNodeInfo> groupNames = findNodesByIds(root, pkg, "name_in_group_tv");
    return groupNames != null && !groupNames.isEmpty();
  }

  private static AccessibilityNodeInfo findMessageList(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo list = findFirstByIds(root, pkg, "list");
    if (list != null) return list;
    AccessibilityNodeInfo rv = findFirstByClass(root, "androidx.recyclerview.widget.RecyclerView");
    if (rv != null) return rv;
    return findFirstByClass(root, "android.widget.ListView");
  }

  private static AccessibilityNodeInfo findSendButton(AccessibilityNodeInfo root, String pkg) {
    String[] directIds = new String[] { "send", "send_btn", "send_container" };
    for (int i = 0; i < directIds.length; i++) {
      AccessibilityNodeInfo node = findFirstByIds(root, pkg, directIds[i]);
      if (node != null) return node;
    }
    AccessibilityNodeInfo actionBtn = findFirstByIds(root, pkg, "conversation_entry_action_button");
    if (actionBtn != null && hasSendContentDescription(actionBtn)) {
      return actionBtn;
    }
    List<AccessibilityNodeInfo> candidates = new ArrayList<>();
    collectClickableNodes(root, candidates);
    for (int i = 0; i < candidates.size(); i++) {
      AccessibilityNodeInfo node = candidates.get(i);
      if (hasSendContentDescription(node)) {
        return node;
      }
    }
    return null;
  }

  private static boolean hasSendContentDescription(AccessibilityNodeInfo node) {
    if (node == null) return false;
    CharSequence desc = node.getContentDescription();
    if (desc != null) {
      String lower = desc.toString().trim().toLowerCase(Locale.ROOT);
      if (lower.equals("send") || lower.equals("send message") || lower.equals("भेजें") || lower.equals("পাঠান")) {
        return true;
      }
    }
    for (int i = 0; i < node.getChildCount(); i++) {
      if (hasSendContentDescription(node.getChild(i))) return true;
    }
    return false;
  }

  private int findBottomIncomingMessageIndex(AccessibilityNodeInfo listNode, String pkg, int entryTop, int screenWidth) {
    int count = listNode.getChildCount();
    for (int i = count - 1; i >= 0; i--) {
      AccessibilityNodeInfo row = listNode.getChild(i);
      if (row == null || !row.isVisibleToUser()) continue;
      Rect rowBounds = new Rect();
      row.getBoundsInScreen(rowBounds);
      if (rowBounds.top >= entryTop) continue;

      if (isOutgoingMessageRow(row, pkg, screenWidth)) {
        return -1;
      }

      String msgText = extractRowMessageText(row, pkg);
      if (msgText.isEmpty()) continue;
      if (looksLikeDateOrDivider(msgText)) continue;
      return i;
    }
    return -1;
  }

  private void collectRecentContextTurns(
      AccessibilityNodeInfo listNode,
      String pkg,
      int entryTop,
      int screenWidth,
      String chatTitle,
      int beforeChildIndex,
      List<String> rolesOut,
      List<String> textsOut) {
    if (listNode == null || beforeChildIndex <= 0) return;
    int start = Math.max(0, beforeChildIndex - 8);
    for (int i = start; i < beforeChildIndex; i++) {
      AccessibilityNodeInfo row = listNode.getChild(i);
      if (row == null || !row.isVisibleToUser()) continue;
      Rect rowBounds = new Rect();
      row.getBoundsInScreen(rowBounds);
      if (rowBounds.top >= entryTop) continue;
      String msgText = extractRowMessageText(row, pkg);
      if (msgText.isEmpty() || looksLikeDateOrDivider(msgText)) continue;
      if (AutoReplyBrain.isSystemStatusMessage(chatTitle, msgText)) continue;
      boolean outgoing = isOutgoingMessageRow(row, pkg, screenWidth);
      rolesOut.add(outgoing ? "model" : "user");
      textsOut.add(msgText);
    }
  }

  private static boolean isOutgoingMessageRow(AccessibilityNodeInfo row, String pkg, int screenWidth) {
    List<AccessibilityNodeInfo> ticks = findNodesByIds(row, pkg, "status");
    if (ticks != null && !ticks.isEmpty()) return true;
    List<AccessibilityNodeInfo> tickAlt = findNodesByIds(row, pkg, "status_icon");
    if (tickAlt != null && !tickAlt.isEmpty()) return true;

    if (hasOutgoingContentDesc(row)) return true;

    if (screenWidth > 0) {
      Rect textRect = findMessageBubbleBounds(row, pkg);
      if (textRect != null) {
        float centerX = (textRect.left + textRect.right) * 0.5f;
        if ((textRect.right > screenWidth * 0.80f && textRect.left > screenWidth * 0.20f)
            || (centerX > screenWidth * 0.58f && textRect.left > screenWidth * 0.24f)) {
          return true;
        }
      }
    }
    return false;
  }

  private static boolean hasOutgoingContentDesc(AccessibilityNodeInfo node) {
    if (node == null) return false;
    CharSequence desc = node.getContentDescription();
    if (desc != null) {
      String lower = desc.toString().toLowerCase(Locale.ROOT);
      if (lower.contains("delivered") || lower.contains("read") || lower.equals("sent")
          || lower.contains("pending") || lower.contains("sending") || lower.contains("waiting")) {
        return true;
      }
    }
    for (int i = 0; i < node.getChildCount(); i++) {
      if (hasOutgoingContentDesc(node.getChild(i))) return true;
    }
    return false;
  }

  private static Rect findMessageBubbleBounds(AccessibilityNodeInfo row, String pkg) {
    String[] bubbleIds = new String[] { "message_text", "caption", "image_holder", "media_container" };
    for (int i = 0; i < bubbleIds.length; i++) {
      AccessibilityNodeInfo bubbleNode = findFirstByIds(row, pkg, bubbleIds[i]);
      if (bubbleNode != null) {
        Rect r = new Rect();
        bubbleNode.getBoundsInScreen(r);
        return r;
      }
    }
    for (int i = 0; i < row.getChildCount(); i++) {
      AccessibilityNodeInfo child = row.getChild(i);
      if (child == null || !child.isVisibleToUser()) continue;
      Rect r = new Rect();
      child.getBoundsInScreen(r);
      if (r.width() > 30 && r.height() > 20) return r;
    }
    return null;
  }

  private static String extractRowMessageText(AccessibilityNodeInfo row, String pkg) {
    AccessibilityNodeInfo direct = findFirstByIds(row, pkg, "message_text");
    if (direct != null && direct.getText() != null) {
      String directStr = direct.getText().toString().trim();
      if (!directStr.isEmpty()) return directStr;
    }
    AccessibilityNodeInfo caption = findFirstByIds(row, pkg, "caption");
    if (caption != null && caption.getText() != null) {
      String capStr = caption.getText().toString().trim();
      if (!capStr.isEmpty()) return capStr;
    }
    List<AccessibilityNodeInfo> tvs = new ArrayList<>();
    collectNodesByClass(row, "android.widget.TextView", tvs);
    String best = "";
    for (int i = 0; i < tvs.size(); i++) {
      AccessibilityNodeInfo tv = tvs.get(i);
      if (!tv.isVisibleToUser() || tv.getText() == null) continue;
      String viewId = tv.getViewIdResourceName();
      if (viewId != null && (viewId.endsWith(":id/date") || viewId.endsWith(":id/name_in_group_tv") || viewId.endsWith(":id/quoted_title"))) {
        continue;
      }
      String txt = tv.getText().toString().trim();
      if (txt.isEmpty() || looksLikeTimeOrStatus(txt)) continue;
      if (txt.length() > best.length()) best = txt;
    }
    if (!best.isEmpty()) return best;

    // Recognize visible photo/media bubble inside chat rows cleanly without crashing or skipping captions
    if (findFirstByIds(row, pkg, "image") != null || findFirstByIds(row, pkg, "image_holder") != null) {
      return "📷 Photo";
    }
    if (findFirstByIds(row, pkg, "video_holder") != null || findFirstByIds(row, pkg, "video") != null) {
      return "🎥 Video";
    }
    return "";
  }

  private static boolean looksLikeTimeOrStatus(String text) {
    String lower = text.trim().toLowerCase(Locale.ROOT);
    if (lower.matches("^\\d{1,2}:\\d{2}(\\s*(am|pm))?$")) return true;
    if (lower.equals("online") || lower.equals("typing…") || lower.equals("typing...")
        || lower.startsWith("recording audio") || lower.startsWith("last seen")) return true;
    return false;
  }

  private static boolean looksLikeDateOrDivider(String text) {
    String lower = text.trim().toLowerCase(Locale.ROOT);
    if (lower.equals("today") || lower.equals("yesterday")) return true;
    if (lower.matches("^\\d+\\s+unread\\s+messages?$")) return true;
    if (lower.contains("end-to-end encrypted") || lower.contains("security code changed")) return true;
    return false;
  }

  private static AccessibilityNodeInfo findFirstByClass(AccessibilityNodeInfo root, String className) {
    if (root == null) return null;
    if (className.equals(String.valueOf(root.getClassName())) && root.isVisibleToUser()) return root;
    for (int i = 0; i < root.getChildCount(); i++) {
      AccessibilityNodeInfo found = findFirstByClass(root.getChild(i), className);
      if (found != null) return found;
    }
    return null;
  }

  private static void collectNodesByClass(AccessibilityNodeInfo root, String className, List<AccessibilityNodeInfo> out) {
    if (root == null) return;
    if (className.equals(String.valueOf(root.getClassName()))) out.add(root);
    for (int i = 0; i < root.getChildCount(); i++) {
      collectNodesByClass(root.getChild(i), className, out);
    }
  }

  private static void collectClickableNodes(AccessibilityNodeInfo root, List<AccessibilityNodeInfo> out) {
    if (root == null) return;
    if (root.isClickable() && root.isVisibleToUser()) out.add(root);
    for (int i = 0; i < root.getChildCount(); i++) {
      collectClickableNodes(root.getChild(i), out);
    }
  }

  private volatile long lastVoiceDispatchTapAt = 0L;

  private boolean handlePendingVoiceDispatch(
      SharedPreferences prefs,
      AccessibilityNodeInfo root,
      String rootPkg,
      AutoReplyBrain.PendingVoiceDispatch pending) {
    if (pending == null || root == null) return false;
    if (!pending.targetPkg.isEmpty() && !pending.targetPkg.equals(rootPkg)) return false;
    long now = System.currentTimeMillis();
    if ((now - lastVoiceDispatchTapAt) < 280L) return true;

    String normTarget = AutoReplyBrain.normalizeForDedup(pending.targetSender);
    String currentTitle = WhatsAppAutoReplyService.canonicalSenderName(extractChatTitle(root, rootPkg));
    String normTitle = AutoReplyBrain.normalizeForDedup(currentTitle);

    AccessibilityNodeInfo contactMatch = findMatchingContactRow(root, normTarget);
    if (!pending.contactSelected && contactMatch != null) {
      AccessibilityNodeInfo rowTarget = findClickableSelfOrParent(contactMatch);
      if (rowTarget != null && rowTarget.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
        lastVoiceDispatchTapAt = now;
        AutoReplyBrain.markPendingVoiceContactSelected();
        mainHandler.postDelayed(trailingScanRunnable, 360L);
        return true;
      }
    }

    if (!pending.contactSelected && contactMatch == null && !pending.targetSender.isEmpty()) {
      AccessibilityNodeInfo searchField = findFirstByIds(root, rootPkg, "search_src_text");
      if (searchField == null) searchField = findFirstByClass(root, "android.widget.EditText");
      if (searchField != null && searchField.isVisibleToUser()) {
        CharSequence existing = searchField.getText();
        String existingStr = existing == null ? "" : existing.toString().trim();
        if (!AutoReplyBrain.normalizeForDedup(existingStr).equals(normTarget)) {
          Bundle args = new Bundle();
          args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, pending.targetSender);
          if (searchField.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            lastVoiceDispatchTapAt = now;
            mainHandler.postDelayed(trailingScanRunnable, 420L);
            return true;
          }
        }
      } else {
        AccessibilityNodeInfo searchBtn = findFirstByIds(root, rootPkg, "menuitem_search");
        if (searchBtn == null) searchBtn = findSearchIconByDescription(root);
        AccessibilityNodeInfo searchTarget = findClickableSelfOrParent(searchBtn);
        if (searchTarget != null && searchTarget.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
          lastVoiceDispatchTapAt = now;
          mainHandler.postDelayed(trailingScanRunnable, 360L);
          return true;
        }
      }
    }

    boolean directHeaderMatches = !normTarget.isEmpty() && !normTitle.isEmpty()
      && (normTitle.equals(normTarget) || normTitle.contains(normTarget));
    if (pending.contactSelected || directHeaderMatches) {
      AccessibilityNodeInfo sendBtn = findSendButton(root, rootPkg);
      AccessibilityNodeInfo target = findClickableSelfOrParent(sendBtn);
      if (target != null && target.isEnabled() && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
        lastVoiceDispatchTapAt = now;
        boolean stillOnPicker = contactMatch != null || findFirstByIds(root, rootPkg, "contactpicker_row_name") != null;
        if (stillOnPicker) {
          AutoReplyBrain.markPendingVoiceContactSelected();
          mainHandler.postDelayed(trailingScanRunnable, 450L);
          return true;
        }
        AutoReplyBrain.clearPendingVoiceDispatch();
        String okNote = "Real " + pending.voiceName + " AI voice audio dispatched to " + pending.targetSender + " in WhatsApp.";
        AutoReplyBrain.updateIncomingVoiceResult(
          this,
          prefs,
          pending.incomingId,
          "sent",
          pending.spokenText,
          pending.voiceName,
          pending.fileName,
          0L,
          okNote
        );
        AutoReplyBrain.recordEvent(
          this,
          prefs,
          pending.targetSender,
          "AI Voice Auto-Reply",
          "[Voice · " + pending.voiceName + "] " + pending.spokenText,
          "sent",
          okNote
        );
        return true;
      }
    }
    return false;
  }

  private static AccessibilityNodeInfo findSearchIconByDescription(AccessibilityNodeInfo root) {
    if (root == null) return null;
    CharSequence desc = root.getContentDescription();
    if (desc != null && root.isVisibleToUser()) {
      String lower = desc.toString().toLowerCase(Locale.ROOT).trim();
      if ("search".equals(lower) || lower.contains("search")) {
        return root;
      }
    }
    for (int i = 0; i < root.getChildCount(); i++) {
      AccessibilityNodeInfo match = findSearchIconByDescription(root.getChild(i));
      if (match != null) return match;
    }
    return null;
  }

  private static AccessibilityNodeInfo findMatchingContactRow(AccessibilityNodeInfo root, String normTarget) {
    if (root == null || normTarget == null || normTarget.isEmpty()) return null;
    List<AccessibilityNodeInfo> tvs = new ArrayList<>();
    collectNodesByClass(root, "android.widget.TextView", tvs);
    for (int i = 0; i < tvs.size(); i++) {
      AccessibilityNodeInfo tv = tvs.get(i);
      if (tv == null || !tv.isVisibleToUser() || tv.getText() == null) continue;
      String candidate = AutoReplyBrain.normalizeForDedup(WhatsAppAutoReplyService.canonicalSenderName(tv.getText().toString()));
      if (candidate.isEmpty()) continue;
      if (candidate.equals(normTarget) || (normTarget.length() >= 3 && candidate.contains(normTarget))) {
        AccessibilityNodeInfo parentClickable = findClickableSelfOrParent(tv);
        if (parentClickable != null) return tv;
      }
    }
    return null;
  }

  @Override
  public void onInterrupt() {}

  @Override
  public void onDestroy() {
    serviceConnected = false;
    notifyStateChanged();
    mainHandler.removeCallbacksAndMessages(null);
    executor.shutdownNow();
    super.onDestroy();
  }
}
