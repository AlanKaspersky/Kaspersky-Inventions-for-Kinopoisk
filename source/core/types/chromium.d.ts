interface ExtensionMessageSender {
  id?: string;
  url?: string;
  frameId?: number;
}

declare const chrome: {
  runtime: {
    id: string;
    getURL(path: string): string;
    getManifest(): { options_ui?: { page: string } };
    openOptionsPage(): Promise<void>;
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: {
      addListener(listener: (
        message: unknown,
        sender: ExtensionMessageSender,
        reply: (response: unknown) => void,
      ) => true | undefined): void;
    };
  };
  action: {
    onClicked: { addListener(listener: () => void): void };
  };
};
