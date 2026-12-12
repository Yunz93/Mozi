// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { useAppStore } from "../../store/appStore";
import { readDraftBackup } from "../../utils/draftBackup";
import { checkedDocumentWrite } from "./checkedDocumentWrite";

const path = "/vault/checked.md";
it("keeps both versions when another window writes during a save", async () => {
  useAppStore.setState({
    lastSavedContent: { [path]: "original" },
    fileContents: { [path]: "local" },
  });
  const writeFile = vi.fn();
  const writeFileIfUnchanged = vi.fn(async () => false);
  const fs = {
    readFile: async () => "original",
    writeFile,
    writeFileIfUnchanged,
  };
  expect(await checkedDocumentWrite(fs, path, path, "local")).toBe(false);
  expect(writeFileIfUnchanged).toHaveBeenCalledWith(path, "local", "original");
  expect(writeFile).not.toHaveBeenCalled();
  expect(readDraftBackup(path)).toBe("local");
});
it("does not overwrite files after a failed read", async () => {
  const writeFile = vi.fn();
  const fs = {
    readFile: async () => {
      throw new Error("EACCES");
    },
    writeFile,
  };
  await expect(checkedDocumentWrite(fs, path, path, "local")).rejects.toThrow(
    "EACCES",
  );
  expect(writeFile).not.toHaveBeenCalled();
});
