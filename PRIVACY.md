# Privacy policy

This policy covers the StackLab desktop app. Your workspace, saved requests and
preferences live on your computer. The services you connect to may keep their
own records.

## Local data and controls

- **Request history** records up to 100 completed requests per workspace,
  including unsaved requests. Entries include origin, method, time, status,
  duration and an optional container ID. They exclude paths, query values,
  headers and bodies. Disable recording to stop new entries. Choose **Clear**
  in History to delete existing entries.
- **Credentials** can stay in the session or be saved through Windows Credential
  Manager, macOS Keychain or Linux Secret Service. Use **Auth → Remove** to
  delete a saved credential. Removing a workspace queues its credentials for
  deletion if the store is locked.
- **Registry sign-ins** keep the registry address and user name in the app's
  data folder and the password in the system credential store. While a download,
  build or push runs, the password is also in a temporary file that only your
  user account can read. Use **Images → Registries → Sign out** to delete a
  sign-in.
- **Mock routes** and their replies are saved on your computer without
  encryption. Remove personal data from replies you save. The mock server
  accepts connections only from this computer. **Allow web pages** lets any
  page open in your browser read its replies.
- **Copies and exports** can expose secrets. Copying logs preserves the original
  lines. Export masking can miss sensitive text. Workspace backups may include
  history, and container backups are unencrypted and can include environment
  variables and files. Review copies before sharing and delete unwanted archives
  separately.

## Network connections

By default, StackLab checks GitHub for updates at startup and every six hours.
GitHub receives your IP address and the request for release information.
Update checks exclude workspace contents, container data and credentials.
Disable **Check for updates automatically** in **About** to stop scheduled
checks. Manual checks and downloads still contact GitHub.

When you send a request, the destination receives the request data and any
credentials you attach. Schema imports and OAuth requests contact the specified
servers. Remote engine operations send commands and relevant data to the
configured host. Image checks, pulls, builds and pushes can contact registries.
Searching for images sends your search text to Docker Hub when you choose
**Search**. Engine setup
may download components from their distributors.

Optional Trivy scans use a temporary local image archive, including for remote
images. Trivy can download vulnerability databases. StackLab disables Trivy
telemetry and dependency lookups for these scans and removes temporary scan
files afterward.

For privacy concerns, follow the [private reporting instructions](SECURITY.md).
Keep credentials, logs and workspace files out of public issues.
