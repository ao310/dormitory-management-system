# Dormitory Management System · 宿舍管理系统

**A zero-install, offline-first dormitory management system for factories and employee housing.**

No Java, no Node.js, no MySQL, no Redis, no Docker, no cloud account. Download the ZIP, double-click one `.bat` file, and a multi-user web system is running on a Windows PC in about 10 seconds — reachable from every phone on the same Wi-Fi, with all data staying inside a single local file.

[中文说明](README.zh-CN.md) · [Deployment guide (CN)](宿舍管理系统_Windows桌面版/使用说明.md)

![platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20any%20OS%20with%20Python%203.11-blue)
![runtime](https://img.shields.io/badge/runtime-embedded%20Python%203.11%20%C2%B7%20stdlib%20only-success)
![database](https://img.shields.io/badge/database-SQLite%20single%20file-informational)
![deps](https://img.shields.io/badge/third--party%20dependencies-0-brightgreen)
![license](https://img.shields.io/badge/license-MIT-yellow)

---


## Why this project exists

Employee dormitories in manufacturing plants are not "student dormitories". Real operations look like this:

- Rooms are owned by **labor agencies / subsidiaries**, not by "classes". One room can host people from several agencies, and the roster changes weekly.
- Electricity and water are **not** smart-metered per bed. One person walks the floor once a month, writes kWh / m³ into a spreadsheet, a second person checks it, and only then is the bill settled.
- A broken socket means a bed **cannot** be assigned — but nothing in a paper process prevents it.
- The people who fill in data, the people who approve it, and the people who only read it are **different people with different permissions**.
- IT has one afternoon to deploy it, and there is no budget for a database license.

Most dormitory systems on GitHub are graduation projects built around a university model: student → class → dorm, one role for everything, and a mandatory MySQL + Redis + Node backend. This project is built for the factory reality above, and it is engineered so that a non-technical site administrator can deploy and back it up alone.

---

## Highlights

| # | Capability | What makes it different |
|---|---|---|
| 1 | **True zero-install deployment** | Python 3.11.9 embeddable runtime is bundled. `一键部署到服务器.bat` opens the firewall port, registers a boot-time scheduled task, starts a self-healing daemon, verifies readiness, then opens the browser. |
| 2 | **One-file database** | Everything lives in `宿舍数据.db` (SQLite, WAL). Copy one file = full backup. No MySQL, no Redis, no migrations to run by hand. |
| 3 | **Two-stage utility workflow** | Admin publishes a billing period and unit prices → each room's kWh / m³ is filled in month by month (auto-saved on blur as *pending*) → a **separate reviewer** approves or rejects → approved rows are locked and flow into the bill automatically. This matches how plant dorm utilities are actually billed. |
| 4 | **Maintenance blocks bed assignment** | A repair ticket can flag "water unavailable" / "electricity unavailable". Until it is closed, new check-ins and transfers into that room are **blocked**; closing the ticket restores the room automatically. Per-category SLA hours with overdue warnings. |
| 5 | **Three-level space drill-down** | Area (plant / workshop) → Floor → Room. Every level is a list you can create, edit and delete in place; dashed cells are **edit-in-place and auto-save**. |
| 6 | **Full room asset ledger** | 696 seeded asset rows across water, electricity, gas, network, TV, computer, AC, beds, wardrobes, desks. Category, spec, quantity, unit, install date, status (available / disabled / to-repair / missing), one-click template fill, CSV export. |
| 7 | **Searchable dropdowns everywhere** | Every selector is a type-to-filter combobox with continuous-character fuzzy matching (`1-9` matches `109`), keyboard navigation, Enter to select, Esc to close — no more scrolling through 560 beds. |
| 8 | **Real import, not a stub** | CSV / XLSX import with UTF-8 **and** GBK detection, upsert by unique key, per-row error reporting, plus batch update scoped by plant, floor or selected rooms. |
| 9 | **Role separation with audit trail** | 4 roles, 14 granular permissions, per-user enable/disable, password reset, and an operation log you can read. |
| 10 | **Mobile as a PWA** | Open `http://<server-ip>:5000` on a phone in the same LAN, "Add to Home Screen", and it runs full-screen like an app — same backend, live data, no extra build. |
| 11 | **Ships with realistic demo data** | 58 rooms / 560 beds / 395 residents (70.5% occupancy), 6 utility reports, 2 repair tickets, 13 dictionary sets — enough to evaluate every screen immediately. |
| 12 | **Zero third-party dependencies** | `ThreadingHTTPServer` + `sqlite3` + vanilla HTML/CSS/JS. No pip install, no npm install, no framework upgrade treadmill, no supply-chain surface. |

---

## Feature map

### 1. Dashboard
Occupancy KPI computed live (rooms in use, beds in use, occupancy rate vs. a configurable target), plus a "dorm-hut" style board grouped by **Area → Floor**, filterable by area and by room status (free / occupied / locked / maintenance).

### 2. Space registry (Area → Floor → Room)
Three-level drill-down, each level an editable list. Areas are pre-seeded as "Plant 1 / Workshop 2" with floors 1–3; new areas can be created with auto-generated floors. Room forms read area and floor from this tree in real time.

### 3. Room profiles and room types
Room types (standard / VIP / N-person, sortable, enable-disable), occupancy attribute (male / female / couple / unrestricted), bed capacity = hard cap for headcount, with occupied and available beds counted automatically.

### 4. Room asset ledger
Per-room inventory of facilities and items with category, spec, quantity, unit, configuration date, remark and lifecycle status. Changing the water/electricity item status keeps the room's utility-availability flag in sync. Template fill, CSV export.

### 5. Check-in / check-out / transfer
Check-in against an explicit room and bed with capacity and uniqueness validation (database-level constraint plus transaction, so two clerks cannot grab the same bed). Check-out records the leave reason. Transfer moves a resident between rooms and keeps a transfer history. Resident traceability API (`/api/person/trace`) shows the full stay history of a person.

### 6. Utility metering (electricity + water)
Admin defines the billing period, electricity unit price, shared-loss rate and optional water unit price. A filler enters monthly kWh / m³ per room; values are saved on blur as **pending**; a reviewer approves, rejects, or approves all pending rows at once. Approved records lock and are carried into the settlement. A water price of 0 means "metered but not billed".

### 7. Utility settlement
Bill generation per period, bill detail lines, pro-rated daily allocation (`/api/bill/detail_days`), status transitions and export — so a mid-month move-out can be split by days automatically.

### 8. Maintenance
Tickets by category (water/electric, doors & windows, furniture, sanitary, network, other) and urgency (normal / urgent / critical), configurable SLA per category with overdue alerts, water/electric unavailability flags that interact with check-in and transfer, and a close action restricted to the reviewer role.

### 9. Dictionaries, users, audit
13 dictionary sets (labor agency, personnel tag, room type, room status, leave reason, check-in source, bed status, repair category, utility availability, urgency, occupancy attribute, asset category, asset status). User management with role assignment, enable/disable, password reset; operation log for every write action.

### 10. Import / export / batch operations
Every business page that exports CSV also offers "Import CSV" and "Batch adjust". Import supports UTF-8 and GBK, matches by unique key, and reports errors line by line. Batch adjust can target a whole plant, a floor, or hand-picked rooms. A unified "Historical data import" page exposes all templates.

### 11. Deployment and operations scripts
| File | Purpose |
|---|---|
| `一键部署到服务器.bat` | One-time server deployment: firewall rule for TCP 5000, boot-time scheduled task, start daemon, readiness check, open browser |
| `服务器常驻.bat` | Keep-alive wrapper: restarts the service within 3 s if it exits |
| `启动系统.bat` | Temporary local run with a console window (close window = stop) |
| `打开系统.url` | Day-to-day shortcut to the login page |
| `数据备份.bat` / `备份数据.py` | Consistent SQLite backup into `备份\`, keeps the latest 30 copies |
| `卸载服务器部署.bat` | Removes the scheduled task and firewall rule — **never deletes data** |

---

## Quick start

### Option A — Windows, portable (recommended)

1. `Code → Download ZIP` on this repository and extract it to a **local disk** (e.g. `C:\DormitorySystem`). Do not run it from inside the ZIP or from a network share such as `\\Mac\Home`.
2. Double-click **`宿舍管理系统_Windows桌面版/一键部署到服务器.bat`** and accept the administrator prompt.
3. The browser opens the login page. Sign in with `admin` / `admin123`.
4. On a phone connected to the same Wi-Fi, open `http://<server-ip>:5000` — or "Add to Home Screen" for a full-screen app.

The service now starts automatically after every reboot; if it crashes it is restarted within 3 seconds.

### Option B — Any OS with Python 3.11+

```bash
cd 宿舍管理系统_Windows桌面版
python3 server.py          # tries ports 5000-5009 and opens the browser
```

The embedded `runtime/` folder is only needed on Windows; on macOS/Linux the system Python is used. The database file is created automatically on first start.

### Default accounts

| Account | Password | Role | Permissions |
|---|---|---|---|
| `admin` | `admin123` | Administrator | Everything: authorization, parameters, clear-all-data |
| `filler` | `filler123` | Filler | Check-in / check-out / transfer, space & room ledger, room types, monthly electricity & water entry, repair registration |
| `reviewer` | `reviewer123` | Reviewer | Approve / reject utility readings, confirm bills, close repair tickets |
| `viewer` | `viewer123` | Viewer | Read-only and export |

> Change these passwords before any real deployment. Data can be wiped by the administrator from **System parameters → Clear all business data**.

---

## Architecture

```
┌──────────────────────────── Browser (PC + mobile PWA) ────────────────────────────┐
│  Vanilla HTML / CSS / JS · service worker · manifest.json · no build step          │
└───────────────────────────────────┬───────────────────────────────────────────────┘
                                    │  HTTP + JSON (X-Token auth)
┌───────────────────────────────────▼───────────────────────────────────────────────┐
│  server.py — ThreadingHTTPServer, 60+ REST endpoints, static file serving          │
├───────────────────────────────────────────────────────────────────────────────────┤
│  model.py — schema, seed data, business rules, permissions, import/export, audit   │
├───────────────────────────────────────────────────────────────────────────────────┤
│  宿舍数据.db — SQLite 3 (WAL), 19 tables, single file, auto-created                │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- **19 tables**: `dorm_area`, `dorm_floor`, `dorm_room`, `dorm_bed`, `dorm_person`, `dorm_stay`, `dorm_transfer`, `dorm_room_asset`, `dorm_electric_report`, `dorm_water_report`, `dorm_utility_bill`, `dorm_utility_detail`, `dorm_repair`, `sys_dict`, `sys_user`, `sys_session`, `sys_config`, `sys_audit_log`, `sqlite_sequence`.
- **Concurrency**: multi-threaded HTTP server, WAL SQLite, transaction-serialized writes, unique constraints on bed occupancy so concurrent check-ins cannot double-book a bed.
- **Port selection**: 5000 → 5009 automatic fallback, so a busy port never blocks a start.
- **Sessions**: token stored server-side in `sys_session`; every API call is authorized by role → permission mapping, not just by login.
- **Footprint**: 22 MB total including the bundled Python runtime; the business code itself is ~150 KB of Python plus ~600 KB of front-end.

---

## Comparison with existing open-source dormitory systems

Before writing this system we reviewed 20+ dormitory/apartment repositories on GitHub (including projects with 300–1400 stars). None of them covered the combination below:

| Requirement | Typical open-source project | This project |
|---|---|---|
| Deployment | JDK/Maven + MySQL 5.7 + Node + Redis, configured step by step | Double-click one `.bat`, embedded runtime, SQLite |
| Data location | Shared MySQL server, sometimes cloud | One local file, 100% on-premise |
| Utility billing | Water/electricity fee computed per person per day | Admin-published billing period + monthly manual reading + **separate reviewer approval** + locked settlement |
| Maintenance | Simple repair ticket CRUD | Category + SLA + overdue alert + water/electric unavailability that **blocks check-in and transfer** |
| Space model | Student → class → dormitory | Area (plant/workshop) → Floor → Room → Bed, with in-place editing |
| Roles | Usually one admin role, or admin/student | 4 roles × 14 permissions, per-user toggle, audit log |
| Mobile | Often absent or requires a second front-end build | PWA served by the same backend |
| Migration from spreadsheets | Not supported | CSV/XLSX import with GBK detection, upsert, per-row errors, batch adjust |
| Backup | Manual `mysqldump` | One-click consistent backup, keeps 30 copies |

The full survey (repository, stars, license, stack, capability gap) is documented in [宿舍管理系统_Windows桌面版/开源参考与授权说明.md](宿舍管理系统_Windows桌面版/开源参考与授权说明.md).

---

## Data safety and privacy

- No outbound network calls. The application only listens on the LAN; external exposure would require a site-level VPN or reverse proxy (out of scope by design).
- All business data is in `宿舍数据.db`. Backup = copy the file (use `数据备份.bat` for a consistent copy while running).
- Sessions and audit logs are cleared in this repository's shipped database; sample residents use placeholder names, placeholder mobile numbers and placeholder ID numbers.
- **Demo data note**: the seeded dictionaries and person records are anonymized placeholders. Replace them with real data on-site via **Data dictionaries** and **Historical data import**.

---

## Tech stack

| Layer | Choice | License |
|---|---|---|
| Server | Python 3.11 `ThreadingHTTPServer` | PSF License |
| Database | SQLite 3 (bundled with Python, WAL mode) | Public Domain |
| Front end | Hand-written HTML / CSS / vanilla JS, zero framework | MIT (this repository) |
| Runtime bundle | Python 3.11.9 Embeddable for Windows | PSF License |

No GPL/AGPL components, no paid services, no telemetry.

---

## Repository layout

```
宿舍管理系统_Windows桌面版/
├── server.py                    # HTTP server, routing, static serving
├── model.py                     # schema, seed, business logic, permissions
├── static/                      # index.html, style.css, app.js, sw.js, manifest, logos
├── runtime/                     # bundled Python 3.11 (Windows embeddable)
├── 宿舍数据.db                   # SQLite database (demo data)
├── 房间参数.csv                  # room parameter template (58 rooms / 560 beds)
├── 一键部署到服务器.bat           # one-time server deployment
├── 卸载服务器部署.bat             # remove scheduled task + firewall rule
├── 启动系统.bat                  # temporary local start
├── 服务器常驻.bat                # keep-alive wrapper
├── 数据备份.bat / 备份数据.py    # backup
├── 打开系统.url                  # shortcut to the login page
├── 使用说明.md                   # Chinese deployment & usage manual
└── 开源参考与授权说明.md          # open-source survey + licensing
```

---

## FAQ

**Browser says "connection refused"?**
Use `http://127.0.0.1:5000` — plain HTTP, no `s`. If the port is busy the app falls back to 5001/5002…; the console output and `打开系统.url` show the actual port.

**"UNC paths are not supported" or `runtime\python.exe` not found?**
The folder is still inside a ZIP or a network share. Copy it to a local disk first.

**Phone cannot open the page?**
Phone and PC must be on the same LAN; use `http://<server-ip>:5000`; confirm TCP 5000 is allowed by the firewall (the deployment script adds the rule).

**How do I wipe everything and start clean?**
Log in as `admin` → **System parameters** → **Clear all business data** (dictionary values and user accounts are preserved).

**Can I run it on Linux / macOS?**
Yes — `python3 server.py` in the program folder. The bundled `runtime/` is Windows-only and can be ignored. The `.bat` deployment helpers are Windows-only; on Linux use systemd or `nohup`.

---

## Contributing

Issues and pull requests are welcome. Useful contributions: Linux/macOS systemd & launchd service templates, English UI localization, CSV templates for other sites, additional languages, automated tests around the utility workflow.

## License

MIT — see [LICENSE](LICENSE). The bundled Python 3.11.9 runtime remains under the PSF License and SQLite is public domain; full details in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
