# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2027-01-01

### Added

- **A project from the corrective actions of a security review.** *Projects → Import corrective actions* opens the file
  that Security Audit Toolkit saves. It shows the actions with their severity, risk and due date. The chosen and
  corrected ones become tasks of a new planned project, or of an open project that the person manages, and each task
  keeps the link to its risk. An action that is a task already is shown as such and not made again. Nothing is sent
  back. See [the format](docs/corrective-actions.md).

### Changed

- The backup and the export of the suite also have the record that a task was made from. Older files can still be
  restored, but version 0.2.0 does not take a file of this version.

## [0.2.0] - 2027-01-01

### Added

- A project tells its owner and administrators when the details of its customer have changed in the app that they were copied from,
  such as Customer Management. It shows the earlier and the current details, and takes the current ones only when the person chooses it. When
  the details cannot be compared, the page says so and works as before.

### Changed

- The answer to a planned project that another app makes also has the project's `code`.

## [0.1.0] - 2027-01-01

The first version.

### Added

- Internal and customer projects with a code, status, owner, dates, members and their responsibilities, notes and links.
- Tasks and subtasks as a list and on a board, milestones, a page of deadlines, and progress.
- Planned hours, and the actual ones next to them from Timesheet when it is connected.
- Budget and costs without VAT, for the owner of a project and administrators.
- Three roles, checked on the server for every request, and an audit log that cannot be edited.
- Archive, CSV files, a printable project page, a reference file for apps without a server, and a backup file with restoring.
- Finnish and English, a light and a dark theme, and pages for phones.
- Single sign-on with OpenID Connect, and the interfaces of the Business Suite integration contract: dashboard, agenda,
  notifications, projects for other apps, the projects of a customer also by its records in other apps, planned
  projects from an accepted quotation, example data, export and import.
- The example data tells the same story as that of the other apps of Business Suite: the club room renovation has the sum of the
  quotation and the dates of the contract, and links to them, to the customer and to the invoice.
- Optional connections to the customers, people, hours, invoices and task lists of the other apps of Business Suite.
- Isolated mode without any outbound connections.

[Unreleased]: https://github.com/JSP-IT/project-management/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/JSP-IT/project-management/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/JSP-IT/project-management/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/JSP-IT/project-management/releases/tag/v0.1.0
