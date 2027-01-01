Project Management 0.3.0 makes a project of the corrective actions of a security review.

## Added

- **A project from corrective actions.** *Projects → Import corrective actions* reads the file that [Security Audit Toolkit](https://github.com/JSP-IT/security-audit-toolkit) 0.3.0 or newer saves. It shows the actions with their severity, risk and due date. A project manager chooses and corrects them, and they become the tasks of a new planned project or of a project that the person manages. Each task keeps the link to its risk.
- An action is a task only once. When the same file, or a newer one, is opened again, the page tells which actions are tasks already.

Security Audit Toolkit is optional. There is no connection and no setting: a person moves the file, and nothing is sent back. The format is in [docs/corrective-actions.md](https://github.com/JSP-IT/project-management/blob/v0.3.0/docs/corrective-actions.md). Small corrections suit [Business Checklists](https://github.com/JSP-IT/business-checklists), which reads the same file.

## Changed

- The backup and the export of the suite also have the record that a task was made from. Older files can still be restored, but version 0.2.0 does not take a file of this version.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. There are no new settings.

Business Suite 0.23.0 uses this version. Update there the whole suite as its README tells; an older suite stays with version 0.2.

## Downloads

The container image is `ghcr.io/jsp-it/project-management:0.3.0` (or `:0.3`), for `linux/amd64` and `linux/arm64`. The packages `project-management-v0.3.0.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/project-management/blob/main/CHANGELOG.md) for details.
