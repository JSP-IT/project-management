# File of corrective actions

[Security Audit Toolkit](https://github.com/JSP-IT/security-audit-toolkit) registers the risks of a security review and
the corrective actions that reduce them. Project Management makes a project of those actions from a file. Security Audit
Toolkit is not a part of Business Suite, and neither application needs the other.

The file goes one way and by hand: a person saves it there, brings it here and opens it. **Nothing is connected, and
nothing is sent back.** When a task is done here, a person marks the action done there.

[Business Checklists](https://github.com/JSP-IT/business-checklists/blob/main/docs/corrective-actions.md) reads the same
file. Small corrections, which somebody does and ticks off, suit a checklist. Larger work, with several people,
milestones, hours or a budget, suits a project. The two do not know of each other: an action that is taken to both is in
both.

## Importing

*Projects → Import corrective actions* is for project managers and administrators, who can make projects.

1. **Choose the file.** The page shows its actions with their severity, due date and risk. Nothing is saved.
2. **Choose the actions and correct them.** The title, the description and the due date of each task can be changed.

   | In the task | From the file |
   | --- | --- |
   | Title | `title`. A task has at most 200 characters in its title, so a longer one is shortened and is whole in the description. |
   | Description | `instructions`, and after them the severity. Instructions that do not fit in 4000 characters are shortened, and the page says so. |
   | Due date | `dueOn` |
   | Link to the risk | `risk` and `url`. They cannot be changed, and without `url` there is only the text. |

3. **Choose where the tasks go.** A new project, which is planned and owned by the person, or an open project that the
   person manages. People, dates and hours are added on the page of the project, as in any other.
4. **Confirm.** The tasks are made all or none.

**The same action only once.** A task remembers the `id` of its action, and one action can be a task only once in the
whole application, whoever imports it and whether the task is done or its project archived. The same file again, or a
newer one, shows the action under *Tasks already* with a link to its project, or only tells that it is in a project that
the person cannot open. The task does not change, even if the action has new texts in the newer file. Deleting the task
makes the action free again. A [backup](../README.md#backup-and-restore) and the [export of the
suite](api.md#export-and-import) keep the ids and the links.

**Who sees it.** Everyone in the project sees the tasks and the titles of their risks. They tell about weak points that
have not been repaired, so add only the people who need to know. The link opens only for those who can sign in to
Security Audit Toolkit.

## Format, version 1

JSON in UTF-8, at most 1 MB. Security Audit Toolkit [defines and writes
it](https://github.com/JSP-IT/security-audit-toolkit/blob/main/docs/corrective-actions.md). An example is in
[`examples/security-audit-toolkit-corrective-actions.json`](examples/security-audit-toolkit-corrective-actions.json),
and the tests import it.

```json
{
  "format": "business-suite/corrective-actions",
  "version": 1,
  "source": "security-audit-toolkit",
  "exportedAt": "2027-01-01T10:00:00Z",
  "actions": [
    {
      "id": "5b0e7c34-1f8a-4d29-b6c3-9e2d41a7f058",
      "title": "Move the backups to a second location",
      "instructions": "Choose the location and agree on the cost.",
      "dueOn": "2027-03-15",
      "severity": "critical",
      "risk": { "number": 12, "title": "The backups are in the same room as the server" },
      "url": "https://audit.example.com/o/1/risks/12"
    }
  ]
}
```

| Field | Rules |
| --- | --- |
| `format`, `source` | Always as above. Another one is refused. |
| `version` | The whole number `1`. A newer version is refused, and the page asks to update this application. |
| `exportedAt` | When the file was saved, a time with its offset |
| `actions` | 1 to 200 actions |
| `id` | 1 to 50 letters, digits or the marks `.` `_` `:` `-`. Each one only once in the file. |
| `title` | 1 to 300 characters. Line breaks are read as spaces. |
| `instructions` | At most 8000 characters. Can be empty. |
| `dueOn` | `YYYY-MM-DD`, or `null` |
| `severity` | `critical`, `high`, `medium` or `low` |
| `risk` | `number`, a whole number from 1, and `title`, 1 to 300 characters |
| `url` | An `http` or `https` address of at most 500 characters, or `null` |

Texts have no control characters, except line breaks and tabs in the instructions. Unknown fields are ignored, and a
missing `dueOn` or `url` is the same as `null`. If anything is wrong, the whole file is refused, and the page tells what
and in which action.

## Checks on the server

The server checks the file and the person's rights both for the preview and for the import, and trusts nothing that the
page has checked. The id, the risk and its address come always from the file, never from the edited texts. The texts are
shown only as text. The server asks nothing from Security Audit Toolkit, so this works in [isolated
mode](../README.md#isolated-mode) too. The audit log tells who imported and when, without the texts.
