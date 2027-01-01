import { app, Menu, Tray, BrowserWindow, nativeImage } from "electron";
import { setQuitting } from "./main";
import { getAppIconPath } from "./app-icon";
import { mainT, type MainLocale } from "./i18n";

const FALLBACK_ICON_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAFElEQVQ4y2N" +
    "kwAT/GYYBYwYDAKLuAf8LSXNHAAAAABJRU5ErkJggg==",
  "base64"
);

export interface TrayOptions {
  onOpenSettings?: (tab?: "general" | "agent" | "about") => void;
  onCheckForUpdates?: () => void;
}

// FORK: 托盘菜单文案 i18n（上游为硬编码中文/英文）
function buildTrayMenu(
  mainWindow: BrowserWindow,
  options: TrayOptions | undefined,
  locale: MainLocale,
): Menu {
  const showAndFocus = () => {
    if (!mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  };

  return Menu.buildFromTemplate([
    {
      label: mainT("tray.showWindow", locale),
      click: () => {
        showAndFocus();
      },
    },
    {
      label: mainT("tray.settings", locale),
      click: () => {
        showAndFocus();
        options?.onOpenSettings?.("general");
      },
    },
    {
      label: mainT("tray.checkForUpdates", locale),
      click: () => {
        showAndFocus();
        options?.onCheckForUpdates?.();
      },
    },
    { type: "separator" },
    {
      label: mainT("tray.quit", locale),
      click: () => {
        setQuitting(true);
        app.quit();
      },
    },
  ]);
}

/** 语言切换时重建托盘菜单（复用同一 Tray 实例） */
export function updateTrayMenu(
  tray: Tray,
  mainWindow: BrowserWindow,
  options: TrayOptions | undefined,
  locale: MainLocale,
): void {
  tray.setContextMenu(buildTrayMenu(mainWindow, options, locale));
}

export function createTray(
  mainWindow: BrowserWindow,
  options?: TrayOptions,
  locale: MainLocale = "en",
): Tray {
  const iconPath = getAppIconPath(app.getAppPath());

  let icon: Electron.NativeImage;
  try {
    icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) {
      // Fallback: create a minimal 16x16 transparent PNG
      icon = nativeImage.createFromBuffer(FALLBACK_ICON_PNG);
    }
  } catch {
    icon = nativeImage.createFromBuffer(FALLBACK_ICON_PNG);
  }

  const tray = new Tray(icon);
  tray.setToolTip("Pi Agent Desktop");

  const showAndFocus = () => {
    if (!mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  };

  tray.setContextMenu(buildTrayMenu(mainWindow, options, locale));
  tray.on("double-click", () => {
    showAndFocus();
  });

  return tray;
}

