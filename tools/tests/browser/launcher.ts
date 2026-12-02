interface LauncherBrowser {
  runtime: {
    getURL(path: string): string;
    onInstalled: { addListener(listener: () => void): void };
  };
  tabs: {
    create(options: { url: string; active: boolean }): Promise<unknown>;
  };
}

const browser = (globalThis as typeof globalThis & { chrome: LauncherBrowser }).chrome;
browser.runtime.onInstalled.addListener(() => {
  void browser.tabs.create({ url: browser.runtime.getURL("test-runner.html"), active: true })
    .catch((error: unknown) => console.error("Unable to start Cinemetrics browser tests", error));
});
