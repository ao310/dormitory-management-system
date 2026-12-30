# Third-party notices

This repository contains the application code of the Dormitory Management System
(MIT licensed, see [LICENSE](LICENSE)) and, for convenience, a bundled Windows
runtime under `宿舍管理系统_Windows桌面版/runtime/`. The MIT license of this
repository does **not** apply to the bundled runtime below; each component keeps
its own license.

| Component | Location | Version | License | License text |
|---|---|---|---|---|
| Python Embeddable | `宿舍管理系统_Windows桌面版/runtime/` | 3.11.9 | PSF License Agreement | <https://docs.python.org/3/license.html> · local copy: `runtime/LICENSE.txt` |
| SQLite 3 (Python stdlib module + DLL) | `宿舍管理系统_Windows桌面版/runtime/sqlite3.dll`, `_sqlite3.pyd` | as shipped with Python 3.11.9 | Public Domain | <https://www.sqlite.org/copyright.html> |
| Visual C++ runtime (`vcruntime140*.dll`, `libcrypto-3.dll`, `libssl-3.dll`, `libffi-8.dll`) | `宿舍管理系统_Windows桌面版/runtime/` | as shipped with Python 3.11.9 | Part of the CPython Windows distribution (PSF License) | see above |

## Application code

`server.py`, `model.py`, `backup` script and everything under `static/` are
original work and are released under the MIT license.

No GPL / AGPL / LGPL component is included. No telemetry, no outbound network
calls, no paid services.

## Prior art

Before writing this system we reviewed 20+ public dormitory / apartment projects
on GitHub. None of them were copied: the differences that motivated this
implementation (utility submit-review-lock workflow, repair blocking check-ins,
area → floor → room model, CSV import from spreadsheets) are documented in
[宿舍管理系统_Windows桌面版/开源参考与授权说明.md](宿舍管理系统_Windows桌面版/开源参考与授权说明.md).
