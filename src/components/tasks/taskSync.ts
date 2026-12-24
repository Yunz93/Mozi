import type { TranslationKey } from "../../utils/i18n";
import type { TaskCalendarSnapshot } from "../../types/taskCalendar";

type Translate = (key: TranslationKey) => string;

export function taskErrorMessage(error: string, t: Translate) {
  const message = error.replace(/^Error: /, "");
  if (message.endsWith("Knowledge base is unavailable"))
    return message.replace(
      /Knowledge base is unavailable$/,
      t("tasks_vaultUnavailable"),
    );
  if (
    /^(Calendar access is unavailable|Allow full calendar access)/.test(message)
  )
    return t("tasks_calendarPermissionHint");
  if (
    /^(The selected calendar is unavailable|Choose an available writable calendar)/.test(
      message,
    )
  )
    return t("tasks_calendarCheck");
  if (message.startsWith("A previously synced event is now read-only"))
    return t("tasks_calendarReadOnly");
  if (
    /^Calendar (permission request timed out|access is not ready|operation failed|returned no response)/.test(
      message,
    )
  )
    return t("tasks_calendarRetry");
  return error;
}

export function taskSyncState(
  snapshot: TaskCalendarSnapshot | null,
  error: string | null,
  t: Translate,
) {
  const unavailable = snapshot?.vaults.filter((v) => v.unavailable) ?? [];
  const calendarIssue =
    snapshot?.preferences.macCalendar && snapshot.calendarError
      ? taskErrorMessage(snapshot.calendarError, t)
      : null;
  // 原生快照只保留最后一个扫描错误，仍需列出所有不可用的来源。
  const vaultIssue = unavailable.length
    ? unavailable.map((v) => v.name || v.path).join("、") +
      ": " +
      t("tasks_vaultUnavailable")
    : null;
  const detail = snapshot?.error;
  const issue = [
    error && taskErrorMessage(error, t),
    vaultIssue,
    detail &&
      !(vaultIssue && detail.endsWith("Knowledge base is unavailable")) &&
      taskErrorMessage(detail, t),
  ]
    .filter(Boolean)
    .join(" ");
  const hasLocalSuccess =
    snapshot &&
    (snapshot.vaults.length > unavailable.length ||
      snapshot.tasks.some((task) => task.available));
  const failed = error || (issue && (!unavailable.length || !hasLocalSuccess));
  return {
    issue,
    calendarIssue,
    failure: failed
      ? ("tasks_failed" as const)
      : issue || calendarIssue
        ? ("tasks_partialFailure" as const)
        : null,
  };
}
