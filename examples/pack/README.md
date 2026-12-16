# Proposed import fixtures

Use these as format and UI acceptance inputs. Do not copy fixture credentials or data into production. Application schema support is work for the implementing agent.

| Folder | Intended entry | Expected behavior |
|---|---|---|
| container-source | Add container → Upload sources | Manifest-free ZIP. Select Dockerfile. The web service displays only explicitly supplied practice flags at fixed lesson paths. |
| task | Import project | One component. Only guide.txt appears as an attachment. Use a disposable practice flag. |
| compose | Import environment | Expand two services. Expose only web. A shared context may reuse one image. |
| pentest | Import project | Bind workstation@2 to an approved guest image with configured addresses. Supply both flags. Submit /lesson/extra first. Verify both interfaces. |
| ad | Import project | Only starter/message.txt enters the personal repository. The recipe is instructor-owned. Bind course-checker@1 to a trusted assessment job implementing the two named fixture checks. |

The personal fixture uses an instructor recipe path relative to the project root and a build context from the student snapshot. The checker and workstation are placeholders for operator-managed artifacts. No binary disks, cluster credentials, actual checker or real flags are distributed. Use the existing source archive separately for its legacy compatibility test. Each example is supplied as a flat TAR and a single-folder ZIP under fixtures/. Execute python3 verify.py from the extracted pack using Python 3 and PyYAML. This validates package consistency only.
