package com.myraa.mobile;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Context;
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

  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final Map<String, String> baselineByChat = new ConcurrentHashMap<>();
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
  public void onAccessibilityEvent(AccessibilityEvent event) {
    if (event == null) return;
    CharSequence pkgCs = event.getPackageName();
    String pkg = pkgCs == null ? "" : pkgCs.toString();
    if (!WHATSAPP_PKG.equals(pkg) && !WHATSAPP_BIZ_PKG.equals(pkg)) return;

    long now = System.currentTimeMillis();
    if ((now - lastEventCheckAt) < 180L && event.getEventType() == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
      return;
    }
    lastEventCheckAt = now;

    final SharedPreferences prefs = getSharedPreferences(AutoReplyBrain.PREFS_NAME, MODE_PRIVATE);
    if (!prefs.getBoolean("whatsappAutoReplyEnabled", false)) return;
    if (!prefs.getBoolean("whatsappDirectReplyEnabled", true)) return;

    AccessibilityNodeInfo root = getRootInActiveWindow();
    if (root == null) return;

    CharSequence rootPkgCs = root.getPackageName();
    String rootPkg = rootPkgCs == null ? pkg : rootPkgCs.toString();
    if (!WHATSAPP_PKG.equals(rootPkg) && !WHATSAPP_BIZ_PKG.equals(rootPkg)) {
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

    String incomingText = findBottomIncomingMessage(listNode, rootPkg, entryBounds.top, screenWidth);
    if (incomingText == null || incomingText.isEmpty()) return;
    if (AutoReplyBrain.isSystemStatusMessage(chatTitle, incomingText)) return;

    String chatKey = rootPkg + "|" + chatTitle.toLowerCase(Locale.ROOT);
    String normIncoming = AutoReplyBrain.normalizeForDedup(incomingText);
    if (normIncoming.isEmpty()) return;

    // If our own reply just landed as a bubble, skip immediately.
    if (AutoReplyBrain.hasRecentSentEcho(chatKey, incomingText)) {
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

    final AutoReplyBrain.ChatState state = AutoReplyBrain.acquireIncomingSlot(chatKey, chatKey, incomingText, 0L);
    if (state == null) return;

    final String finalPkg = rootPkg;
    final String finalChatKey = chatKey;
    final String finalSender = chatTitle;
    final String finalIncoming = incomingText;
    final boolean finalGroup = isGroup;
    final boolean autoSend = prefs.getBoolean("whatsappAutoSend", true);

    executor.execute(() -> {
      try {
        if (!prefs.getBoolean("whatsappAutoReplyEnabled", false)
            || !prefs.getBoolean("whatsappDirectReplyEnabled", true)) {
          return;
        }
        final String reply = AutoReplyBrain.generateSmartReply(this, prefs, state, finalSender, finalIncoming, finalGroup);
        mainHandler.post(() -> dispatchDirectReply(prefs, finalPkg, finalChatKey, finalSender, finalIncoming, reply, autoSend));
      } catch (Exception error) {
        String msg = error.getMessage() == null ? "Could not generate direct WhatsApp reply." : error.getMessage();
        AutoReplyBrain.recordEvent(this, prefs, finalSender, finalIncoming, "", "failed", msg);
      } finally {
        AutoReplyBrain.releaseInFlight(state);
      }
    });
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

      mainHandler.postDelayed(() -> {
        try {
          AccessibilityNodeInfo postRoot = getRootInActiveWindow();
          if (postRoot == null) {
            AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Typed into WhatsApp chat; tap Send manually.");
            return;
          }
          AccessibilityNodeInfo sendBtn = findSendButton(postRoot, expectedPkg);
          if (sendBtn != null && sendBtn.isClickable() && sendBtn.isEnabled()) {
            boolean clicked = sendBtn.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            if (clicked) {
              AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "sent", "Auto-sent directly inside open WhatsApp chat.");
              return;
            }
          }
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", "Typed into WhatsApp chat; Send button unavailable.");
        } catch (Exception ignored) {}
      }, 150L);
    } catch (Exception e) {
      AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "failed", "Direct chat send error.");
    }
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
    AccessibilityNodeInfo byId = findFirstById(root, pkg + ":id/entry");
    if (byId != null) return byId;
    List<AccessibilityNodeInfo> edits = new ArrayList<>();
    collectNodesByClass(root, "android.widget.EditText", edits);
    int screenHeight = getResources().getDisplayMetrics().heightPixels;
    for (int i = 0; i < edits.size(); i++) {
      AccessibilityNodeInfo ed = edits.get(i);
      if (!ed.isVisibleToUser() || !ed.isEditable()) continue;
      Rect r = new Rect();
      ed.getBoundsInScreen(r);
      if (r.top > screenHeight * 0.45f) return ed;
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
    AccessibilityNodeInfo fab = findFirstById(root, pkg + ":id/scroll_bottom");
    if (fab != null && fab.isVisibleToUser()) return true;
    AccessibilityNodeInfo fabAlt = findFirstById(root, pkg + ":id/conversation_scroll_bottom");
    return fabAlt != null && fabAlt.isVisibleToUser();
  }

  private String extractChatTitle(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo titleNode = findFirstById(root, pkg + ":id/conversation_contact_name");
    if (titleNode != null && titleNode.getText() != null) {
      return titleNode.getText().toString().trim();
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
        if (!candidate.isEmpty() && !looksLikeTimeOrStatus(candidate)) {
          return candidate;
        }
      }
    }
    return "";
  }

  private static boolean detectGroupConversation(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo statusNode = findFirstById(root, pkg + ":id/conversation_contact_status");
    if (statusNode != null && statusNode.getText() != null) {
      String lower = statusNode.getText().toString().trim().toLowerCase(Locale.ROOT);
      if (lower.contains("group info") || lower.contains("participants") || lower.contains(",")) {
        return true;
      }
    }
    List<AccessibilityNodeInfo> groupNames = root.findAccessibilityNodeInfosByViewId(pkg + ":id/name_in_group_tv");
    return groupNames != null && !groupNames.isEmpty();
  }

  private static AccessibilityNodeInfo findMessageList(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo list = findFirstById(root, pkg + ":id/list");
    if (list != null) return list;
    AccessibilityNodeInfo rv = findFirstByClass(root, "androidx.recyclerview.widget.RecyclerView");
    if (rv != null) return rv;
    return findFirstByClass(root, "android.widget.ListView");
  }

  private static AccessibilityNodeInfo findSendButton(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo send = findFirstById(root, pkg + ":id/send");
    if (send != null) return send;
    List<AccessibilityNodeInfo> candidates = new ArrayList<>();
    collectClickableNodes(root, candidates);
    for (int i = 0; i < candidates.size(); i++) {
      AccessibilityNodeInfo node = candidates.get(i);
      CharSequence desc = node.getContentDescription();
      if (desc != null && "send".equalsIgnoreCase(desc.toString().trim())) {
        return node;
      }
    }
    return null;
  }

  private String findBottomIncomingMessage(AccessibilityNodeInfo listNode, String pkg, int entryTop, int screenWidth) {
    int count = listNode.getChildCount();
    for (int i = count - 1; i >= 0; i--) {
      AccessibilityNodeInfo row = listNode.getChild(i);
      if (row == null || !row.isVisibleToUser()) continue;
      Rect rowBounds = new Rect();
      row.getBoundsInScreen(rowBounds);
      if (rowBounds.top >= entryTop) continue;

      if (isOutgoingMessageRow(row, pkg, screenWidth)) {
        return null;
      }

      String msgText = extractRowMessageText(row, pkg);
      if (msgText.isEmpty()) continue;
      if (looksLikeDateOrDivider(msgText)) continue;
      return msgText;
    }
    return null;
  }

  private static boolean isOutgoingMessageRow(AccessibilityNodeInfo row, String pkg, int screenWidth) {
    try {
      List<AccessibilityNodeInfo> ticks = row.findAccessibilityNodeInfosByViewId(pkg + ":id/status");
      if (ticks != null && !ticks.isEmpty()) return true;
      List<AccessibilityNodeInfo> tickAlt = row.findAccessibilityNodeInfosByViewId(pkg + ":id/status_icon");
      if (tickAlt != null && !tickAlt.isEmpty()) return true;
    } catch (Exception ignored) {}

    if (hasOutgoingContentDesc(row)) return true;

    if (screenWidth > 0) {
      Rect textRect = findMessageBubbleBounds(row, pkg);
      if (textRect != null) {
        if (textRect.right > screenWidth * 0.87 && textRect.left > screenWidth * 0.22) {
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
          || lower.contains("pending") || lower.contains("sending")) {
        return true;
      }
    }
    for (int i = 0; i < node.getChildCount(); i++) {
      if (hasOutgoingContentDesc(node.getChild(i))) return true;
    }
    return false;
  }

  private static Rect findMessageBubbleBounds(AccessibilityNodeInfo row, String pkg) {
    AccessibilityNodeInfo textNode = findFirstById(row, pkg + ":id/message_text");
    if (textNode != null) {
      Rect r = new Rect();
      textNode.getBoundsInScreen(r);
      return r;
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
    AccessibilityNodeInfo direct = findFirstById(row, pkg + ":id/message_text");
    if (direct != null && direct.getText() != null) {
      return direct.getText().toString().trim();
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
    return best;
  }

  private static boolean looksLikeTimeOrStatus(String text) {
    String lower = text.trim().toLowerCase(Locale.ROOT);
    if (lower.matches("^\\d{1,2}:\\d{2}(\\s*(am|pm))?$")) return true;
    if (lower.equals("online") || lower.equals("typing…") || lower.equals("typing...") || lower.startsWith("last seen")) return true;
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

  @Override
  public void onInterrupt() {}

  @Override
  public void onDestroy() {
    mainHandler.removeCallbacksAndMessages(null);
    executor.shutdownNow();
    super.onDestroy();
  }
}
