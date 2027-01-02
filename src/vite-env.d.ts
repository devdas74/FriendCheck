/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

interface Window {
  google?: {
    accounts?: {
      oauth2?: {
        initCodeClient(options: {
          client_id: string;
          scope: string;
          ux_mode: "popup";
          redirect_uri: string;
          callback: (response: {
            code?: string;
            error?: string;
            error_description?: string;
          }) => void;
          error_callback?: (error: { type?: string; message?: string }) => void;
        }): { requestCode(): void };
      };
    };
  };
}
