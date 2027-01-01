Project Management 0.2.0 tells when the details of a project's customer have changed in Customer Management.

## Added

- A project tells its owner and administrators when the details of its customer have changed in the app that they were copied from, such as Customer Management. It shows the earlier and the current details, and takes the current ones only when the person chooses it. When the details cannot be compared, the page says so and works as before.

## Changed

- The answer to a planned project that another app makes also has the project's `code`.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. No database changes and no new settings.

Business Suite 0.21.0 uses this version. Update there the whole suite as its README tells; an older suite stays with version 0.1.

## Downloads

The container image is `ghcr.io/jsp-it/project-management:0.2.0` (or `:0.2`), for `linux/amd64` and `linux/arm64`. The packages `project-management-v0.2.0.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/project-management/blob/main/CHANGELOG.md) for details.
