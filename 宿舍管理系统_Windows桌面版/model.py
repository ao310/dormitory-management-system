# -*- coding: utf-8 -*-
"""宿舍人员登记与用电/维修管理系统 — 数据模型与业务逻辑
零第三方依赖：仅使用 Python 标准库 + SQLite。
数据结构严格依据《宿舍人员登记系统_需求与字段规格.docx》（8 张业务表、48 个业务字段）
并扩展账号权限、月度用电人工填报审核、维修时限管理与审计日志。
"""
import sqlite3
import hashlib
import hmac
import secrets
import json
import os
import re
import csv
import io
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, date, timedelta

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# 全部业务数据只存放在程序根目录这"一个" SQLite 文件里，无需另建数据库服务
DATA_DIR = BASE_DIR
DB_PATH = os.path.join(BASE_DIR, "宿舍数据.db")

ROLES = {
    "admin": "管理员",
    "filler": "填报人",
    "reviewer": "审核人",
    "viewer": "查看人",
}

PERMISSIONS = {
    "room.write": ("admin", "filler"),
    "person.write": ("admin", "filler"),
    "stay.write": ("admin", "filler"),
    "utility.fill": ("admin", "filler"),
    "utility.audit": ("admin", "reviewer"),
    "repair.write": ("admin", "filler", "reviewer"),
    "repair.close": ("admin", "reviewer"),
    "dict.write": ("admin",),
    "space.write": ("admin", "filler"),
    "asset.write": ("admin", "filler"),
    "config.write": ("admin",),
    "user.write": ("admin",),
    "import.data": ("admin",),
    "system.reset": ("admin",),
}

DICT_SEED = {
    "D1": ["示例劳务单位A", "示例劳务单位B", "示例劳务单位B-2", "示例劳务单位C", "示例劳务单位D", "示例劳务单位E", "示例劳务单位E-2",
           "示例劳务单位F", "示例劳务单位G", "示例劳务单位H", "示例劳务单位I", "示例劳务单位J", "示例劳务单位K", "示例劳务单位K-2",
           "示例劳务单位L", "示例劳务单位M", "示例劳务单位N", "食堂", "学生", "实习生", "职技校学生"],
    "D2": ["回", "汉亚"],
    "D3": ["6 人间", "8 人间", "10 人间", "12 人间", "14 人间", "20 人间",
           "大间 6 床 + 小间 4 床", "大间 12 床 + 小间 8 床", "大间 + 小间",
           "大间", "小间", "标准间", "VIP 间", "未配置"],
    "D4": ["正常", "锁房", "停用", "维修中"],
    "D5": ["离职", "调宿", "转外住", "其他"],
    "D6": ["新入住", "调宿迁入", "复住"],
    "D7": ["空闲", "在住", "锁定"],
    "D8": ["水电", "门窗", "家具", "卫浴", "网络", "其他"],
    "D9": ["正常", "仅水不可用", "仅电不可用", "水电均不可用"],
    "D10": ["一般", "紧急", "特急"],
    "D11": ["男", "女", "夫妻房", "不限"],
    "D12": ["水电气", "家电", "家具", "网络设备", "卫浴", "其他"],
    "D13": ["可用", "停用", "待维修", "缺失"],
}

# 房间台账可一键添加的常见设施/物品模板（名称、分类、数量、单位）
ASSET_TEMPLATE = [
    ("水", "水电气", 1, "项"), ("电", "水电气", 1, "项"), ("燃气", "水电气", 1, "项"),
    ("网络", "网络设备", 1, "项"), ("床", "家具", 1, "张"), ("空调", "家电", 1, "台"),
    ("电视机", "家电", 1, "台"), ("电脑", "家电", 1, "台"), ("热水器", "卫浴", 1, "台"),
    ("洗衣机", "家电", 1, "台"), ("衣柜", "家具", 1, "个"), ("桌椅", "家具", 1, "套"),
]
DICT_NAMES = {
    "D1": "劳务公司", "D2": "人员编号", "D3": "房间类型", "D4": "房间状态",
    "D5": "退宿原因", "D6": "入住类型", "D7": "床位状态", "D8": "维修大类",
    "D9": "水电不可用状态", "D10": "紧急程度", "D11": "居住属性",
    "D12": "台账物品分类", "D13": "台账物品状态",
}

CONFIG_DEFAULT = {
    "repair_default_hours": "24",
    "repair_hours_水电": "8",
    "repair_hours_门窗": "24",
    "repair_hours_家具": "48",
    "repair_hours_卫浴": "12",
    "repair_hours_网络": "24",
    "repair_hours_其他": "48",
    "target_occupancy_rate": "80",
    "demo_seeded": "1",  # 1 = 不自动生成演示业务数据（0 = 首次启动生成示例数据）
}


class BizError(Exception):
    pass


def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today():
    return date.today().isoformat()


def this_month():
    return date.today().strftime("%Y-%m")


def parse_date(s, field="日期"):
    if not s:
        return None
    s = str(s).strip().replace("/", "-").replace(".", "-")
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", s)
    if not m:
        raise BizError("%s格式不正确，应为 YYYY-MM-DD" % field)
    try:
        d = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        raise BizError("%s不是有效日期" % field)
    return d.isoformat()


def month_bounds(ym):
    if not re.match(r"^\d{4}-(0[1-9]|1[0-2])$", str(ym or "")):
        raise BizError("账期格式不正确，应为 YYYY-MM")
    y, m = map(int, ym.split("-"))
    start = date(y, m, 1)
    end = date(y + 1, 1, 1) - timedelta(days=1) if m == 12 else date(y, m + 1, 1) - timedelta(days=1)
    return start, end


def hash_pw(password, salt=None):
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000)
    return salt + "$" + dk.hex()


def verify_pw(password, stored):
    try:
        salt, digest = stored.split("$", 1)
    except ValueError:
        return False
    return hmac.compare_digest(hash_pw(password, salt).split("$", 1)[1], digest)


def connect():
    os.makedirs(DATA_DIR, exist_ok=True)
    # 兼容旧版本：若旧的 data\dormitory.db 存在而新单文件尚未生成，自动迁移
    if not os.path.exists(DB_PATH):
        legacy = os.path.join(BASE_DIR, "data", "dormitory.db")
        if os.path.exists(legacy):
            import shutil
            shutil.copy2(legacy, DB_PATH)
    conn = sqlite3.connect(DB_PATH, timeout=20)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 20000")
    # DELETE 模式：事务结束不残留 -wal/-shm，始终只有一个数据文件，便于直接复制备份
    conn.execute("PRAGMA journal_mode = DELETE")
    return conn


def rows_to_list(rows):
    return [dict(r) for r in rows]


def perms_for(role):
    return [p for p, roles in PERMISSIONS.items() if role in roles]


def require(user, perm):
    if user["role"] not in PERMISSIONS.get(perm, ()):
        raise BizError("当前角色（%s）无此操作权限" % ROLES.get(user["role"], user["role"]))


def audit(conn, user, action, target="", detail=""):
    conn.execute(
        "INSERT INTO sys_audit_log(operator, role, action, target, detail, create_time) VALUES(?,?,?,?,?,?)",
        (user["username"] if user else "system", user["role"] if user else "system", action, str(target), str(detail), now()),
    )


def get_config(conn):
    return {r["cfg_key"]: r["cfg_value"] for r in conn.execute("SELECT cfg_key, cfg_value FROM sys_config")}


def get_dict(conn, code=None):
    sql = "SELECT dict_code, dict_value, sort_no, is_enable FROM sys_dict WHERE is_enable=1"
    args = []
    if code:
        sql += " AND dict_code=?"
        args.append(code)
    sql += " ORDER BY dict_code, sort_no, dict_value"
    d = {}
    for r in conn.execute(sql, args):
        d.setdefault(r["dict_code"], []).append(r["dict_value"])
    return d if code is None else d.get(code, [])


def repair_deadline(conn, category, created_at=None):
    cfg = get_config(conn)
    hours = cfg.get("repair_hours_" + str(category)) or cfg.get("repair_default_hours") or "24"
    try:
        h = float(hours)
    except ValueError:
        h = 24.0
    base = datetime.strptime(created_at, "%Y-%m-%d %H:%M:%S") if created_at else datetime.now()
    return (base + timedelta(hours=h)).strftime("%Y-%m-%d %H:%M:%S"), h


def recalc_room(conn, room_no):
    cnt = conn.execute(
        "SELECT COUNT(*) AS c FROM dorm_stay WHERE room_no=? AND (check_out_date IS NULL OR check_out_date='')",
        (room_no,),
    ).fetchone()["c"]
    total = conn.execute("SELECT bed_total FROM dorm_room WHERE room_no=?", (room_no,)).fetchone()
    total = total["bed_total"] if total else 0
    conn.execute("UPDATE dorm_room SET occupied=?, available=? WHERE room_no=?", (cnt, max(0, total - cnt), room_no))
    return cnt


def recalc_person(conn, person_id):
    active = conn.execute(
        "SELECT COUNT(*) AS c FROM dorm_stay WHERE person_id=? AND (check_out_date IS NULL OR check_out_date='')",
        (person_id,),
    ).fetchone()["c"]
    if active > 0:
        status = "在住"
    else:
        row = conn.execute(
            "SELECT check_out_date FROM dorm_stay WHERE person_id=? ORDER BY check_out_date DESC LIMIT 1",
            (person_id,),
        ).fetchone()
        status = "已退宿" if row and row["check_out_date"] else "未入住"
    conn.execute("UPDATE dorm_person SET person_status=? WHERE person_id=?", (status, person_id))


def recalc_beds(conn):
    """按在住记录同步床位状态（锁定床位保持锁定）"""
    conn.execute("UPDATE dorm_bed SET bed_status='空闲' WHERE bed_status!='锁定'")
    for r in conn.execute(
        "SELECT room_no, bed_no FROM dorm_stay WHERE (check_out_date IS NULL OR check_out_date='') AND bed_no IS NOT NULL"
    ):
        conn.execute(
            "UPDATE dorm_bed SET bed_status='在住' WHERE room_no=? AND bed_no=? AND bed_status!='锁定'",
            (r["room_no"], r["bed_no"]),
        )
    for r in conn.execute("SELECT room_no FROM dorm_room"):
        recalc_room(conn, r["room_no"])
    for r in conn.execute("SELECT person_id FROM dorm_person"):
        recalc_person(conn, r["person_id"])


def refresh_repair_effects(conn):
    """根据未结维修单同步房间维修状态与水电不可用标记"""
    conn.execute("UPDATE dorm_room SET water_available=1, power_available=1 WHERE 1=1")
    conn.execute("UPDATE dorm_room SET room_status='正常' WHERE room_status='维修中'")
    for r in conn.execute("SELECT * FROM dorm_repair WHERE status IN ('待处理','处理中')"):
        wa, pa = 1, 1
        util = r["utility_status"] or "正常"
        if util in ("仅水不可用", "水电均不可用"):
            wa = 0
        if util in ("仅电不可用", "水电均不可用"):
            pa = 0
        conn.execute(
            "UPDATE dorm_room SET room_status='维修中', water_available=?, power_available=? WHERE room_no=?",
            (wa, pa, r["room_no"]),
        )
    for r in conn.execute("SELECT room_no FROM dorm_room WHERE room_status IN ('锁房','停用')"):
        conn.execute("UPDATE dorm_room SET water_available=1, power_available=1 WHERE room_no=?", (r["room_no"],))
    sync_utility_assets(conn)


def _migrate_space(c):
    """旧库平滑升级：补齐空间档案列、区域/楼层归档与房间设施台账"""
    cols = {r["name"] for r in c.execute("PRAGMA table_info(dorm_room)")}
    if "area_id" not in cols:
        c.execute("ALTER TABLE dorm_room ADD COLUMN area_id INTEGER")
    if "floor_id" not in cols:
        c.execute("ALTER TABLE dorm_room ADD COLUMN floor_id INTEGER")
    # 初始区域与楼层档案：一工厂 / 二车间，各自 1、2、3 楼
    if c.execute("SELECT COUNT(*) FROM dorm_area").fetchone()[0] == 0:
        for name, code, typ, addr, sort in [
            ("一工厂", "F1", "工厂", "老厂区宿舍楼", 1),
            ("二车间", "F2", "车间", "新厂区宿舍楼", 2),
        ]:
            cur = c.execute(
                "INSERT INTO dorm_area(area_name,area_code,area_type,address,sort_no,is_enable,create_by,create_time) VALUES(?,?,?,?,?,1,?,?)",
                (name, code, typ, addr, sort, "system", now()))
            aid = cur.lastrowid
            for f in (1, 2, 3):
                c.execute(
                    "INSERT INTO dorm_floor(area_id,floor_no,floor_name,sort_no,is_enable,create_by,create_time) VALUES(?,?,?,?,1,?,?)",
                    (aid, f, "%d 楼" % f, f, "system", now()))
    assign_rooms_space(c)
    seed_room_assets(c)


def _migrate_utility(c):
    """旧库平滑升级：补齐用水填报与账单用水字段"""
    for table, cols in [
        ("dorm_utility_bill", [("water_price", "REAL DEFAULT 0"), ("total_m3", "REAL DEFAULT 0")]),
        ("dorm_utility_detail", [("water_fee", "REAL DEFAULT 0"), ("m3", "REAL DEFAULT 0")]),
    ]:
        have = {r["name"] for r in c.execute("PRAGMA table_info(%s)" % table)}
        for col, ddl in cols:
            if col not in have:
                c.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, col, ddl))


def assign_rooms_space(c):
    """仅把「尚未归档」的房间归入区域-楼层；已人工调整的归属不会被覆盖"""
    areas = c.execute("SELECT area_id FROM dorm_area ORDER BY sort_no, area_id").fetchall()
    if not areas:
        return
    n = len(areas)
    for r in c.execute("SELECT room_no, floor FROM dorm_room WHERE area_id IS NULL OR floor_id IS NULL").fetchall():
        rn = str(r["room_no"])
        fl = int(r["floor"]) if r["floor"] is not None else (int(rn[0]) if rn[:1].isdigit() else 1)
        tail = int(rn[-1]) if rn[-1:].isdigit() else 0
        aid = areas[(tail + 1) % n]["area_id"]
        f = c.execute("SELECT floor_id FROM dorm_floor WHERE area_id=? AND floor_no=?", (aid, fl)).fetchone()
        if not f:
            c.execute("INSERT OR IGNORE INTO dorm_floor(area_id,floor_no,floor_name,sort_no,is_enable,create_by,create_time) VALUES(?,?,?,?,1,?,?)",
                      (aid, fl, "%d 楼" % fl, fl, "system", now()))
            f = c.execute("SELECT floor_id FROM dorm_floor WHERE area_id=? AND floor_no=?", (aid, fl)).fetchone()
        c.execute("UPDATE dorm_room SET area_id=?,floor_id=? WHERE room_no=?", (aid, f["floor_id"], rn))


def seed_room_assets(c):
    """每个房间预置设施与物品台账；水电气/网络/床为启用项，其余为可选（可用可不用）"""
    core = {"水", "电", "燃气", "网络", "床"}
    for r in c.execute("SELECT room_no,bed_total,water_available,power_available FROM dorm_room").fetchall():
        rn = r["room_no"]
        if c.execute("SELECT COUNT(*) FROM dorm_room_asset WHERE room_no=?", (rn,)).fetchone()[0]:
            continue
        for name, cat, qty, unit in ASSET_TEMPLATE:
            used = 1 if name in core else 0
            status = "可用"
            if name == "水" and not r["water_available"]:
                status = "停用"
            if name == "电" and not r["power_available"]:
                status = "停用"
            c.execute(
                """INSERT OR IGNORE INTO dorm_room_asset(room_no,asset_name,asset_category,qty,unit,is_used,asset_status,create_by,create_time)
                   VALUES(?,?,?,?,?,?,?,?,?)""",
                (rn, name, cat, r["bed_total"] if name == "床" else qty, unit, used, status, "system", now()))


def sync_utility_assets(c, room_no=None):
    """房间水电可用状态 → 台账中「水 / 电」项状态，保持单一口径"""
    sql = """SELECT room_no,water_available,power_available FROM dorm_room"""
    args = []
    if room_no:
        sql += " WHERE room_no=?"
        args.append(room_no)
    for r in c.execute(sql, args).fetchall():
        c.execute("UPDATE dorm_room_asset SET asset_status=? WHERE room_no=? AND asset_name='水' AND asset_category='水电气'",
                  ("可用" if r["water_available"] else "停用", r["room_no"]))
        c.execute("UPDATE dorm_room_asset SET asset_status=? WHERE room_no=? AND asset_name='电' AND asset_category='水电气'",
                  ("可用" if r["power_available"] else "停用", r["room_no"]))


def init_db():
    conn = connect()
    c = conn.cursor()
    c.executescript("""
    CREATE TABLE IF NOT EXISTS dorm_area (
        area_id INTEGER PRIMARY KEY AUTOINCREMENT, area_name TEXT NOT NULL UNIQUE,
        area_code TEXT, area_type TEXT DEFAULT '工厂', manager TEXT, phone TEXT, address TEXT,
        sort_no INTEGER DEFAULT 0, is_enable INTEGER DEFAULT 1, remark TEXT,
        create_by TEXT, create_time TEXT, update_by TEXT, update_time TEXT
    );
    CREATE TABLE IF NOT EXISTS dorm_floor (
        floor_id INTEGER PRIMARY KEY AUTOINCREMENT, area_id INTEGER NOT NULL,
        floor_no INTEGER NOT NULL, floor_name TEXT, manager TEXT, sort_no INTEGER DEFAULT 0,
        is_enable INTEGER DEFAULT 1, remark TEXT,
        create_by TEXT, create_time TEXT, update_by TEXT, update_time TEXT,
        UNIQUE(area_id, floor_no),
        FOREIGN KEY(area_id) REFERENCES dorm_area(area_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS dorm_room (
        room_no TEXT PRIMARY KEY, floor INTEGER NOT NULL, room_type TEXT, bed_total INTEGER NOT NULL,
        gender_limit TEXT, room_status TEXT DEFAULT '正常', wifi_ssid TEXT, wifi_pwd TEXT,
        occupied INTEGER DEFAULT 0, available INTEGER DEFAULT 0,
        water_available INTEGER DEFAULT 1, power_available INTEGER DEFAULT 1,
        area_id INTEGER, floor_id INTEGER,
        remark TEXT, create_by TEXT, create_time TEXT, update_by TEXT, update_time TEXT
    );
    CREATE TABLE IF NOT EXISTS dorm_room_asset (
        asset_id INTEGER PRIMARY KEY AUTOINCREMENT, room_no TEXT NOT NULL,
        asset_name TEXT NOT NULL, asset_category TEXT DEFAULT '其他', spec TEXT,
        qty INTEGER DEFAULT 1, unit TEXT DEFAULT '台', is_used INTEGER DEFAULT 1,
        asset_status TEXT DEFAULT '可用', buy_date TEXT, remark TEXT,
        create_by TEXT, create_time TEXT, update_by TEXT, update_time TEXT,
        UNIQUE(room_no, asset_name),
        FOREIGN KEY(room_no) REFERENCES dorm_room(room_no) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS dorm_bed (
        bed_id INTEGER PRIMARY KEY AUTOINCREMENT, room_no TEXT NOT NULL, bed_no INTEGER NOT NULL,
        bed_code TEXT UNIQUE, bed_status TEXT DEFAULT '空闲', remark TEXT,
        FOREIGN KEY(room_no) REFERENCES dorm_room(room_no) ON DELETE CASCADE,
        UNIQUE(room_no, bed_no)
    );
    CREATE TABLE IF NOT EXISTS dorm_person (
        person_id INTEGER PRIMARY KEY AUTOINCREMENT, person_name TEXT NOT NULL, gender TEXT NOT NULL,
        company TEXT, person_tag TEXT, mobile TEXT, id_card TEXT UNIQUE,
        person_status TEXT DEFAULT '未入住', remark TEXT, create_time TEXT
    );
    CREATE TABLE IF NOT EXISTS dorm_stay (
        stay_id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL,
        person_name TEXT, company TEXT, room_no TEXT NOT NULL, bed_no INTEGER,
        check_in_date TEXT NOT NULL, check_out_date TEXT, stay_status TEXT DEFAULT '在住',
        stay_type TEXT DEFAULT '新入住', leave_reason TEXT, bill_days INTEGER DEFAULT 0,
        remark TEXT, create_by TEXT, create_time TEXT,
        FOREIGN KEY(person_id) REFERENCES dorm_person(person_id)
    );
    CREATE TABLE IF NOT EXISTS dorm_transfer (
        transfer_id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL, transfer_type TEXT,
        from_room_no TEXT, from_bed_no INTEGER, to_room_no TEXT, to_bed_no INTEGER,
        transfer_date TEXT, transfer_reason TEXT, remark TEXT, create_by TEXT, create_time TEXT
    );
    CREATE TABLE IF NOT EXISTS dorm_utility_bill (
        bill_id INTEGER PRIMARY KEY AUTOINCREMENT, bill_month TEXT UNIQUE NOT NULL,
        unit_price REAL, share_rate REAL, water_price REAL DEFAULT 0, bill_status TEXT DEFAULT '草稿',
        total_days INTEGER DEFAULT 0, total_amount REAL DEFAULT 0, total_kwh REAL DEFAULT 0,
        total_m3 REAL DEFAULT 0,
        due_date TEXT, create_by TEXT, create_time TEXT, confirm_by TEXT, confirm_time TEXT
    );
    CREATE TABLE IF NOT EXISTS dorm_utility_detail (
        detail_id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL, room_no TEXT,
        person_id INTEGER, person_name TEXT, company TEXT, bill_days INTEGER,
        utility_fee REAL, share_fee REAL, water_fee REAL DEFAULT 0, total_fee REAL, room_subtotal REAL,
        adjust_flag INTEGER DEFAULT 0, kwh REAL DEFAULT 0, m3 REAL DEFAULT 0, remark TEXT,
        FOREIGN KEY(bill_id) REFERENCES dorm_utility_bill(bill_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS dorm_water_report (
        report_id INTEGER PRIMARY KEY AUTOINCREMENT, bill_month TEXT NOT NULL, room_no TEXT NOT NULL,
        m3 REAL NOT NULL DEFAULT 0, remark TEXT, reporter TEXT, report_time TEXT,
        status TEXT DEFAULT '待审核', reviewer TEXT, review_time TEXT, review_note TEXT,
        UNIQUE(bill_month, room_no)
    );
    CREATE TABLE IF NOT EXISTS sys_dict (
        dict_id INTEGER PRIMARY KEY AUTOINCREMENT, dict_code TEXT NOT NULL, dict_value TEXT NOT NULL,
        sort_no INTEGER DEFAULT 0, is_enable INTEGER DEFAULT 1, UNIQUE(dict_code, dict_value)
    );
    CREATE TABLE IF NOT EXISTS sys_user (
        user_id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
        display_name TEXT, role TEXT NOT NULL, password_hash TEXT NOT NULL,
        enabled INTEGER DEFAULT 1, create_time TEXT, last_login TEXT
    );
    CREATE TABLE IF NOT EXISTS sys_session (
        token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, create_time TEXT, expire_time TEXT
    );
    CREATE TABLE IF NOT EXISTS sys_config (
        cfg_key TEXT PRIMARY KEY, cfg_value TEXT, cfg_name TEXT, cfg_desc TEXT
    );
    CREATE TABLE IF NOT EXISTS sys_audit_log (
        log_id INTEGER PRIMARY KEY AUTOINCREMENT, operator TEXT, role TEXT, action TEXT,
        target TEXT, detail TEXT, create_time TEXT
    );
    CREATE TABLE IF NOT EXISTS dorm_electric_report (
        report_id INTEGER PRIMARY KEY AUTOINCREMENT, bill_month TEXT NOT NULL, room_no TEXT NOT NULL,
        kwh REAL NOT NULL DEFAULT 0, remark TEXT, reporter TEXT, report_time TEXT,
        status TEXT DEFAULT '待审核', reviewer TEXT, review_time TEXT, review_note TEXT,
        UNIQUE(bill_month, room_no)
    );
    CREATE TABLE IF NOT EXISTS dorm_repair (
        repair_id INTEGER PRIMARY KEY AUTOINCREMENT, room_no TEXT NOT NULL, category TEXT NOT NULL,
        urgency TEXT DEFAULT '一般', utility_status TEXT DEFAULT '正常', problem TEXT NOT NULL,
        status TEXT DEFAULT '待处理', limit_hours REAL DEFAULT 24, deadline TEXT,
        overdue INTEGER DEFAULT 0, handler TEXT, result TEXT,
        reporter TEXT, create_time TEXT, finish_time TEXT, close_time TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_stay_room ON dorm_stay(room_no, check_out_date);
    CREATE INDEX IF NOT EXISTS idx_stay_person ON dorm_stay(person_id);
    CREATE INDEX IF NOT EXISTS idx_bed_room ON dorm_bed(room_no);
    CREATE INDEX IF NOT EXISTS idx_repair_room ON dorm_repair(room_no, status);
    CREATE INDEX IF NOT EXISTS idx_asset_room ON dorm_room_asset(room_no);
    """)
    _migrate_space(c)
    _migrate_utility(c)
    c.execute("CREATE INDEX IF NOT EXISTS idx_room_area ON dorm_room(area_id, floor_id)")
    # 字典
    for code, vals in DICT_SEED.items():
        for i, v in enumerate(vals, 1):
            c.execute("INSERT OR IGNORE INTO sys_dict(dict_code,dict_value,sort_no,is_enable) VALUES(?,?,?,1)", (code, v, i))
    # 配置
    cfg_names = {
        "repair_default_hours": ("维修默认处理时限（小时）", "新增维修单的默认时限，管理员可随时调整"),
        "target_occupancy_rate": ("目标入住率（%）", "看板按此目标计算实际占用与目标差额，例如 80%"),
        "demo_seeded": ("初始数据标记", "1 表示已预置初始数据"),
    }
    for k, v in CONFIG_DEFAULT.items():
        nm, desc = cfg_names.get(k, ("维修时限-%s" % k.replace("repair_hours_", ""), "按维修大类配置的处理时限（小时）"))
        c.execute("INSERT OR IGNORE INTO sys_config(cfg_key,cfg_value,cfg_name,cfg_desc) VALUES(?,?,?,?)", (k, v, nm, desc))
    # 默认账号
    if c.execute("SELECT COUNT(*) FROM sys_user").fetchone()[0] == 0:
        for uname, disp, role, pwd in [
            ("admin", "系统管理员", "admin", "admin123"),
            ("filler", "宿舍填报员", "filler", "filler123"),
            ("reviewer", "审核人", "reviewer", "reviewer123"),
            ("viewer", "查看人员", "viewer", "viewer123"),
        ]:
            c.execute(
                "INSERT INTO sys_user(username,display_name,role,password_hash,enabled,create_time) VALUES(?,?,?,?,1,?)",
                (uname, disp, role, hash_pw(pwd), now()),
            )
    conn.commit()
    if get_config(conn).get("demo_seeded") == "0" and c.execute("SELECT COUNT(*) FROM dorm_room").fetchone()[0] == 0:
        seed_initial(conn)
    conn.close()


def _room_params():
    """基础参数取程序目录『房间参数.csv』；后续维护一律以数据库为准"""
    path = os.path.join(BASE_DIR, "房间参数.csv")
    out = []
    if os.path.exists(path):
        import csv as _csv
        with open(path, "r", encoding="utf-8-sig", newline="") as f:
            for r in _csv.DictReader(f):
                rn = (r.get("房号") or "").strip()
                if not rn.isdigit():
                    continue
                def n(v):
                    v = (v or "").strip()
                    return int(v) if v.isdigit() else 0
                beds = n(r.get("总床位"))
                gender = (r.get("性别") or "").strip()
                if gender not in ("男", "女"):
                    gender = "不限"
                out.append({
                    "room_no": rn, "bed_total": beds, "occupied": min(n(r.get("已住")), beds),
                    "gender": gender,
                    "room_type": ((r.get("房间类型") or "").strip() if (r.get("房间类型") or "").strip() not in ("", "-") else ("未配置" if not beds else "标准间")),
                    "remark": (r.get("补充备注") or "").strip(),
                })
    if not out:
        out = [{"room_no": "101", "bed_total": 4, "occupied": 3, "gender": "男",
                "room_type": "4 人间", "remark": ""}]
    return out


def seed_initial(conn):
    """按基础参数生成房间、床位与在住记录；床位数即该房间可住人数上限"""
    companies = ["示例劳务单位A", "示例劳务单位B", "示例劳务单位C", "示例劳务单位D",
                 "示例劳务单位E", "示例劳务单位F", "示例劳务单位G", "示例劳务单位H"]
    surnames = "王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤"
    given = ["伟", "强", "磊", "洋", "静", "敏", "鹏", "勇", "杰", "芳", "明", "丽", "超", "婷",
             "军", "涛", "燕", "翔", "峰", "雪", "凯", "宇", "娜", "波", "华", "琳", "建", "平",
             "辉", "玲", "桂", "兰", "文", "斌", "梅", "霞", "荣", "昊", "晨", "露"]
    idx = 0
    for r in _room_params():
        rn, beds, occ = r["room_no"], r["bed_total"], r["occupied"]
        conn.execute(
            "INSERT INTO dorm_room(room_no,floor,room_type,bed_total,gender_limit,room_status,wifi_ssid,wifi_pwd,occupied,available,water_available,power_available,remark,create_by,create_time) VALUES(?,?,?,?,?,?,?,?,0,?,1,1,?,?,?)",
            (rn, int(rn[0]), r["room_type"], beds, r["gender"], "正常",
             "WIFI-" + rn, "", beds, r["remark"], "admin", now()),
        )
        for i in range(1, beds + 1):
            conn.execute("INSERT INTO dorm_bed(room_no,bed_no,bed_code,bed_status) VALUES(?,?,?,?)",
                         (rn, i, "%s-%02d" % (rn, i), "空闲"))
        for j in range(occ):
            name = surnames[idx % len(surnames)] + given[(idx // len(surnames)) % len(given)]
            g = r["gender"] if r["gender"] in ("男", "女") else ("男" if (idx + int(rn)) % 2 == 0 else "女")
            comp = companies[idx % len(companies)]
            cur = conn.execute(
                "INSERT INTO dorm_person(person_name,gender,company,person_tag,mobile,id_card,person_status,remark,create_time) VALUES(?,?,?,?,?,?,?,?,?)",
                (name, g, comp, "回" if idx % 5 == 0 else "", "13%09d" % (100000000 + idx),
                 "33010219900101%04d" % (idx + 1), "在住", "", now()),
            )
            pid = cur.lastrowid
            d = (date.today() - timedelta(days=20 + idx % 60)).isoformat()
            conn.execute(
                "INSERT INTO dorm_stay(person_id,person_name,company,room_no,bed_no,check_in_date,check_out_date,stay_status,stay_type,leave_reason,remark,create_by,create_time) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (pid, name, comp, rn, j + 1, d, None, "在住", "新入住", "", "", "admin", now()),
            )
            idx += 1
    # 两条未结维修（选全空房间，不影响参数表中的在住数据）
    dl, _ = repair_deadline(conn, "水电", (datetime.now() - timedelta(hours=30)).strftime("%Y-%m-%d %H:%M:%S"))
    conn.execute(
        "INSERT INTO dorm_repair(room_no,category,urgency,utility_status,problem,status,limit_hours,deadline,overdue,reporter,create_time) VALUES(?,?,?,?,?,?,?,?,1,?,?)",
        ("118", "水电", "紧急", "水电均不可用", "房间跳闸且停水，禁止安排入住", "处理中", 8, dl,
         "admin", (datetime.now() - timedelta(hours=30)).strftime("%Y-%m-%d %H:%M:%S")),
    )
    dl2, h2 = repair_deadline(conn, "门窗")
    conn.execute(
        "INSERT INTO dorm_repair(room_no,category,urgency,utility_status,problem,status,limit_hours,deadline,overdue,reporter,create_time) VALUES(?,?,?,?,?,?,?,?,0,?,?)",
        ("303", "门窗", "一般", "仅电不可用", "插座面板损坏待更换", "待处理", h2, dl2, "admin", now()),
    )
    # 月度用电人工填报（一条待审核、一条已通过）
    ym = this_month()
    conn.execute(
        "INSERT INTO dorm_electric_report(bill_month,room_no,kwh,remark,reporter,report_time,status) VALUES(?,?,?,?,?,?,?)",
        (ym, "102", 168.5, "本月空调用电偏高", "filler", now(), "待审核"),
    )
    conn.execute(
        "INSERT INTO dorm_electric_report(bill_month,room_no,kwh,remark,reporter,report_time,status,reviewer,review_time) VALUES(?,?,?,?,?,?,?,?,?)",
        (ym, "201", 142.0, "按月填报", "filler", now(), "已通过", "reviewer", now()),
    )
    prev = (date.today().replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
    conn.execute(
        "INSERT INTO dorm_utility_bill(bill_month,unit_price,share_rate,bill_status,total_days,total_amount,total_kwh,create_by,create_time,confirm_by,confirm_time) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (prev, 1.10, 0.19, "已确认", 1120, 1444.80, 980, "admin", now(), "admin", now()),
    )
    recalc_beds(conn)
    refresh_repair_effects(conn)
    assign_rooms_space(conn)
    seed_room_assets(conn)
    conn.execute("UPDATE sys_config SET cfg_value='1' WHERE cfg_key='demo_seeded'")
    conn.commit()


# ---------------- 认证 ----------------

def login(conn, username, password):
    r = conn.execute("SELECT * FROM sys_user WHERE username=?", (username,)).fetchone()
    if not r or not r["enabled"] or not verify_pw(password or "", r["password_hash"]):
        raise BizError("账号或密码错误，或账号已被停用")
    token = secrets.token_hex(24)
    exp = (datetime.now() + timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")
    conn.execute("INSERT INTO sys_session(token,user_id,create_time,expire_time) VALUES(?,?,?,?)", (token, r["user_id"], now(), exp))
    conn.execute("UPDATE sys_user SET last_login=? WHERE user_id=?", (now(), r["user_id"]))
    audit(conn, {"username": username, "role": r["role"]}, "登录", username)
    conn.commit()
    return {"token": token, "user": {"user_id": r["user_id"], "username": r["username"], "display_name": r["display_name"], "role": r["role"]}}


def auth_token(conn, token):
    if not token:
        return None
    r = conn.execute("""SELECT u.user_id,u.username,u.display_name,u.role,u.enabled,s.expire_time
                        FROM sys_session s JOIN sys_user u ON u.user_id=s.user_id WHERE s.token=?""", (token,)).fetchone()
    if not r or not r["enabled"] or r["expire_time"] < now():
        return None
    return {"user_id": r["user_id"], "username": r["username"], "display_name": r["display_name"], "role": r["role"]}


def logout(conn, token):
    conn.execute("DELETE FROM sys_session WHERE token=?", (token,))
    conn.commit()


def change_password(conn, user, old_pwd, new_pwd):
    if not new_pwd or len(new_pwd) < 6:
        raise BizError("新密码至少 6 位")
    r = conn.execute("SELECT password_hash FROM sys_user WHERE user_id=?", (user["user_id"],)).fetchone()
    if not verify_pw(old_pwd or "", r["password_hash"]):
        raise BizError("原密码不正确")
    conn.execute("UPDATE sys_user SET password_hash=? WHERE user_id=?", (hash_pw(new_pwd), user["user_id"]))
    audit(conn, user, "修改密码", user["username"])
    conn.commit()


# ---------------- 房间与床位 ----------------

def _floor_of_area(conn, area_id, floor_no):
    """取区域下指定楼层，不存在则自动补建"""
    f = conn.execute("SELECT floor_id FROM dorm_floor WHERE area_id=? AND floor_no=?", (area_id, floor_no)).fetchone()
    if f:
        return f["floor_id"]
    cur = conn.execute(
        "INSERT INTO dorm_floor(area_id,floor_no,floor_name,sort_no,is_enable,create_by,create_time) VALUES(?,?,?,?,1,?,?)",
        (area_id, floor_no, "%d 楼" % floor_no, floor_no, "system", now()))
    return cur.lastrowid


def save_room(conn, user, p):
    require(user, "room.write")
    room_no = str(p.get("room_no", "")).strip()
    if not re.match(r"^\d{1,4}$", room_no):
        raise BizError("房间号须为 1–4 位数字")
    bed_total = int(p.get("bed_total") or 0)
    floor = int(room_no[0])
    exists = conn.execute("SELECT * FROM dorm_room WHERE room_no=?", (room_no,)).fetchone()
    if exists:
        bed_total = int(p.get("bed_total") or exists["bed_total"])
        if p.get("bed_total") not in (None, "") and not (1 <= bed_total <= 20):
            raise BizError("床位数须为 1–20")
        if bed_total < exists["occupied"]:
            raise BizError("床位数不能小于当前已住人数 %d" % exists["occupied"])
        if p.get("gender_limit") in ("男", "女") and exists["occupied"] > 0:
            occ_g = conn.execute("""SELECT DISTINCT p.gender FROM dorm_stay s JOIN dorm_person p ON p.person_id=s.person_id
                                    WHERE s.room_no=? AND (s.check_out_date IS NULL OR s.check_out_date='')""", (room_no,)).fetchall()
            if any(g["gender"] != p["gender_limit"] for g in occ_g):
                raise BizError("该房间已有不同性别在住人员，不能修改居住属性")
        fields = ["room_type", "bed_total", "gender_limit", "room_status", "wifi_ssid", "wifi_pwd",
                  "remark", "area_id", "floor_id"]
        vals = [(exists[f] if p.get(f) in (None, "") else p.get(f)) for f in fields]
        # 楼层变更：同步展示楼层号，并自动带出该楼层所属区域
        if p.get("floor_id") not in (None, ""):
            f = conn.execute("SELECT * FROM dorm_floor WHERE floor_id=?", (p["floor_id"],)).fetchone()
            if not f:
                raise BizError("所属楼层不存在")
            conn.execute("UPDATE dorm_room SET floor=? WHERE room_no=?", (f["floor_no"], room_no))
            if p.get("area_id") in (None, ""):
                vals[fields.index("area_id")] = f["area_id"]
        # 区域变更：自动迁移到新区域的同号楼层
        if p.get("area_id") not in (None, "") and p.get("floor_id") in (None, ""):
            if not conn.execute("SELECT 1 FROM dorm_area WHERE area_id=?", (p["area_id"],)).fetchone():
                raise BizError("所属区域不存在")
            old = conn.execute("SELECT floor_no FROM dorm_floor WHERE floor_id=?", (exists["floor_id"],)).fetchone()
            fl = old["floor_no"] if old else exists["floor"]
            vals[fields.index("floor_id")] = _floor_of_area(conn, int(p["area_id"]), fl)
        sets = ", ".join(f + "=?" for f in fields) + ", update_by=?, update_time=?"
        conn.execute("UPDATE dorm_room SET " + sets + " WHERE room_no=?",
                     vals + [user["username"], now(), room_no])
        # 床位数量同步
        old_cnt = conn.execute("SELECT COUNT(*) FROM dorm_bed WHERE room_no=?", (room_no,)).fetchone()[0]
        if bed_total > old_cnt:
            for i in range(old_cnt + 1, bed_total + 1):
                conn.execute("INSERT OR IGNORE INTO dorm_bed(room_no,bed_no,bed_code,bed_status) VALUES(?,?,?,?)",
                             (room_no, i, "%s-%02d" % (room_no, i), "空闲"))
        elif bed_total < old_cnt:
            free = conn.execute("SELECT bed_id FROM dorm_bed WHERE room_no=? AND bed_status='空闲' ORDER BY bed_no DESC", (room_no,)).fetchall()
            for b in free[:old_cnt - bed_total]:
                conn.execute("DELETE FROM dorm_bed WHERE bed_id=?", (b["bed_id"],))
        audit(conn, user, "编辑房间", room_no, json.dumps(p, ensure_ascii=False))
    else:
        if not (1 <= bed_total <= 20):
            raise BizError("床位数须为 1–20")
        if p.get("room_status") == "维修中":
            raise BizError("新建房间状态不能为维修中，请先登记维修单")
        area_id, floor_id = p.get("area_id") or None, p.get("floor_id") or None
        if floor_id:
            f = conn.execute("SELECT * FROM dorm_floor WHERE floor_id=?", (floor_id,)).fetchone()
            if not f:
                raise BizError("所属楼层不存在")
            area_id = f["area_id"]
            floor = f["floor_no"]
        elif area_id:
            floor_id = _floor_of_area(conn, int(area_id), floor)
        else:
            a = conn.execute("SELECT area_id FROM dorm_area ORDER BY sort_no, area_id LIMIT 1").fetchone()
            if a:
                area_id = a["area_id"]
                floor_id = _floor_of_area(conn, area_id, floor)
        conn.execute(
            """INSERT INTO dorm_room(room_no,floor,room_type,bed_total,gender_limit,room_status,wifi_ssid,wifi_pwd,
               occupied,available,water_available,power_available,area_id,floor_id,remark,create_by,create_time)
               VALUES(?,?,?,?,?,?,?,?,0,?,1,1,?,?,?,?,?)""",
            (room_no, floor, p.get("room_type") or "标准间", bed_total, p.get("gender_limit") or "不限",
             p.get("room_status") or "正常", p.get("wifi_ssid") or "", p.get("wifi_pwd") or "",
             bed_total, area_id, floor_id, p.get("remark") or "", user["username"], now()),
        )
        for i in range(1, bed_total + 1):
            conn.execute("INSERT INTO dorm_bed(room_no,bed_no,bed_code,bed_status) VALUES(?,?,?,?)",
                         (room_no, i, "%s-%02d" % (room_no, i), "空闲"))
        seed_room_assets(conn)
        audit(conn, user, "新增房间", room_no, "床位数=%d · 类型=%s" % (bed_total, p.get("room_type") or "标准间"))
    recalc_room(conn, room_no)
    conn.commit()
    return {"room_no": room_no}


def delete_room(conn, user, room_no):
    require(user, "room.write")
    if conn.execute("SELECT COUNT(*) FROM dorm_stay WHERE room_no=?", (room_no,)).fetchone()[0] > 0:
        raise BizError("该房间存在入住历史记录，不可删除；请改为『停用』")
    conn.execute("DELETE FROM dorm_room_asset WHERE room_no=?", (room_no,))
    conn.execute("DELETE FROM dorm_bed WHERE room_no=?", (room_no,))
    conn.execute("DELETE FROM dorm_room WHERE room_no=?", (room_no,))
    audit(conn, user, "删除房间", room_no)
    conn.commit()


# ---------------- 空间档案：区域 → 楼层 → 房间 → 房间台账 ----------------

ROOM_INLINE_FIELDS = ("room_type", "bed_total", "gender_limit", "room_status",
                      "wifi_ssid", "wifi_pwd", "remark", "area_id", "floor_id")


def space_tree(conn, user=None):
    """三级空间档案总数据：区域、楼层、房间、房间类型字典、台账模板"""
    areas = rows_to_list(conn.execute("SELECT * FROM dorm_area ORDER BY sort_no, area_id"))
    floors = rows_to_list(conn.execute("SELECT * FROM dorm_floor ORDER BY area_id, floor_no, floor_id"))
    rooms = rows_to_list(conn.execute(
        """SELECT r.*, a.area_name, a.area_code, a.area_type, f.floor_name, f.floor_no AS floor_no
           FROM dorm_room r LEFT JOIN dorm_area a ON a.area_id=r.area_id
           LEFT JOIN dorm_floor f ON f.floor_id=r.floor_id ORDER BY r.room_no"""))
    counts = {r["room_no"]: r for r in conn.execute(
        "SELECT room_no, COUNT(*) AS n, SUM(CASE WHEN is_used=1 THEN 1 ELSE 0 END) AS used FROM dorm_room_asset GROUP BY room_no")}
    for r in rooms:
        c = counts.get(r["room_no"])
        r["asset_count"] = c["n"] if c else 0
        r["asset_used"] = c["used"] if c else 0
    fmap = {f["floor_id"]: f for f in floors}
    amap = {a["area_id"]: a for a in areas}
    for a in areas:
        a.update({"floors": 0, "rooms": 0, "beds": 0, "occupied": 0, "available": 0, "asset_count": 0})
    for f in floors:
        f.update({"rooms": 0, "beds": 0, "occupied": 0, "available": 0, "asset_count": 0})
    for r in rooms:
        f, a = fmap.get(r["floor_id"]), amap.get(r["area_id"])
        for d in (f, a):
            if d is None:
                continue
            d["rooms"] += 1
            d["beds"] += r["bed_total"]
            d["occupied"] += r["occupied"]
            d["available"] += r["available"]
            d["asset_count"] += r["asset_count"]
    for a in areas:
        a["floors"] = sum(1 for f in floors if f["area_id"] == a["area_id"])
    types = rows_to_list(conn.execute("SELECT * FROM sys_dict WHERE dict_code='D3' ORDER BY sort_no, dict_id"))
    return {
        "areas": areas, "floors": floors, "rooms": rooms,
        "room_types": types,
        "room_usages": get_dict(conn, "D11"),
        "asset_categories": get_dict(conn, "D12"),
        "asset_statuses": get_dict(conn, "D13"),
        "asset_template": [{"name": n, "category": c, "qty": q, "unit": u} for n, c, q, u in ASSET_TEMPLATE],
        "dict_names": DICT_NAMES,
    }


def save_area(conn, user, p):
    require(user, "space.write")
    name = str(p.get("area_name") or "").strip()
    if not (1 <= len(name) <= 30):
        raise BizError("区域名称须为 1–30 字")
    aid = p.get("area_id") or None
    dup = conn.execute("SELECT area_id FROM dorm_area WHERE area_name=?", (name,)).fetchone()
    if dup and dup["area_id"] != aid:
        raise BizError("区域名称已存在")
    fields = ["area_name", "area_code", "area_type", "manager", "phone", "address",
              "sort_no", "is_enable", "remark"]
    vals = [name, p.get("area_code") or "", p.get("area_type") or "工厂", p.get("manager") or "",
            p.get("phone") or "", p.get("address") or "", int(p.get("sort_no") or 0),
            _flag(p.get("is_enable", 1)), p.get("remark") or ""]
    if aid:
        conn.execute("UPDATE dorm_area SET " + ", ".join(f + "=?" for f in fields) + ", update_by=?, update_time=? WHERE area_id=?",
                     vals + [user["username"], now(), aid])
    else:
        cur = conn.execute("INSERT INTO dorm_area(" + ",".join(fields) + ",create_by,create_time) VALUES(" +
                           ",".join("?" for _ in fields) + ",?,?)", vals + [user["username"], now()])
        aid = cur.lastrowid
        try:
            fl_list = [int(x) for x in str(p.get("floor_list") or "1,2,3").replace("，", ",").split(",") if x.strip()]
            fl_list = [f for f in fl_list if 1 <= f <= 99] or [1, 2, 3]
        except (TypeError, ValueError):
            fl_list = [1, 2, 3]
        for fl in sorted(set(fl_list)):
            _floor_of_area(conn, aid, fl)
    audit(conn, user, "维护区域档案" if p.get("area_id") else "新增区域", name, json.dumps(p, ensure_ascii=False))
    conn.commit()
    return {"area_id": aid}


def delete_area(conn, user, area_id):
    require(user, "space.write")
    if conn.execute("SELECT COUNT(*) FROM dorm_room WHERE area_id=?", (area_id,)).fetchone()[0]:
        raise BizError("该区域下仍有房间，请先在房间列表中调整归属后再删除")
    conn.execute("DELETE FROM dorm_floor WHERE area_id=?", (area_id,))
    conn.execute("DELETE FROM dorm_area WHERE area_id=?", (area_id,))
    audit(conn, user, "删除区域", area_id)
    conn.commit()


def save_floor(conn, user, p):
    require(user, "space.write")
    aid = p.get("area_id")
    if not conn.execute("SELECT 1 FROM dorm_area WHERE area_id=?", (aid,)).fetchone():
        raise BizError("所属区域不存在")
    try:
        fl = int(p.get("floor_no") or 0)
    except (TypeError, ValueError):
        raise BizError("楼层号须为数字")
    if not (1 <= fl <= 99):
        raise BizError("楼层号须为 1–99")
    fid = p.get("floor_id") or None
    dup = conn.execute("SELECT floor_id FROM dorm_floor WHERE area_id=? AND floor_no=?", (aid, fl)).fetchone()
    if dup and dup["floor_id"] != fid:
        raise BizError("该区域下已存在此楼层")
    fields = ["area_id", "floor_no", "floor_name", "manager", "sort_no", "is_enable", "remark"]
    vals = [aid, fl, p.get("floor_name") or ("%d 楼" % fl), p.get("manager") or "",
            int(p.get("sort_no") or fl), _flag(p.get("is_enable", 1)), p.get("remark") or ""]
    if fid:
        conn.execute("UPDATE dorm_floor SET " + ", ".join(f + "=?" for f in fields) + ", update_by=?, update_time=? WHERE floor_id=?",
                     vals + [user["username"], now(), fid])
    else:
        cur = conn.execute("INSERT INTO dorm_floor(" + ",".join(fields) + ",create_by,create_time) VALUES(" +
                           ",".join("?" for _ in fields) + ",?,?)", vals + [user["username"], now()])
        fid = cur.lastrowid
    audit(conn, user, "维护楼层档案" if p.get("floor_id") else "新增楼层", "%s-%s" % (aid, fl))
    conn.commit()
    return {"floor_id": fid}


def delete_floor(conn, user, floor_id):
    require(user, "space.write")
    if conn.execute("SELECT COUNT(*) FROM dorm_room WHERE floor_id=?", (floor_id,)).fetchone()[0]:
        raise BizError("该楼层下仍有房间，请先调整房间归属后再删除")
    conn.execute("DELETE FROM dorm_floor WHERE floor_id=?", (floor_id,))
    audit(conn, user, "删除楼层", floor_id)
    conn.commit()


def room_field(conn, user, p):
    """列表行内快速修改单个房间参数（白名单字段，复用完整校验）"""
    f = p.get("field")
    if f not in ROOM_INLINE_FIELDS:
        raise BizError("该参数不支持快速修改")
    return save_room(conn, user, {"room_no": p.get("room_no"), f: p.get("value")})


def room_assets(conn, room_no):
    items = rows_to_list(conn.execute("SELECT * FROM dorm_room_asset WHERE room_no=? ORDER BY asset_category, asset_id", (room_no,)))
    return {"items": items, "categories": get_dict(conn, "D12"),
            "statuses": get_dict(conn, "D13"),
            "template": [{"name": n, "category": c, "qty": q, "unit": u} for n, c, q, u in ASSET_TEMPLATE]}


def _asset_used(v):
    return 1 if v in (1, "1", True, "on", "是", "true", "True") else 0


def save_asset(conn, user, p):
    require(user, "asset.write")
    room_no = str(p.get("room_no") or "").strip()
    if not conn.execute("SELECT 1 FROM dorm_room WHERE room_no=?", (room_no,)).fetchone():
        raise BizError("房间不存在")
    name = str(p.get("asset_name") or "").strip()
    if not (1 <= len(name) <= 30):
        raise BizError("台账项名称须为 1–30 字")
    cat = p.get("asset_category") or "其他"
    status = p.get("asset_status") or "可用"
    if status not in get_dict(conn, "D13"):
        raise BizError("台账状态不合法")
    try:
        qty = int(p.get("qty") or 1)
    except (TypeError, ValueError):
        raise BizError("数量须为数字")
    if not (0 <= qty <= 999):
        raise BizError("数量须为 0–999")
    used = _asset_used(p.get("is_used", 1))
    buy = parse_date(p.get("buy_date"), "配置日期")
    aid = p.get("asset_id") or None
    dup = conn.execute("SELECT asset_id FROM dorm_room_asset WHERE room_no=? AND asset_name=?", (room_no, name)).fetchone()
    if dup and dup["asset_id"] != aid:
        raise BizError("该房间已存在同名台账项，请直接编辑")
    fields = ["asset_name", "asset_category", "spec", "qty", "unit", "is_used", "asset_status", "buy_date", "remark"]
    vals = [name, cat, p.get("spec") or "", qty, p.get("unit") or "项", used, status, buy, p.get("remark") or ""]
    if aid:
        conn.execute("UPDATE dorm_room_asset SET " + ", ".join(f + "=?" for f in fields) +
                     ", update_by=?, update_time=? WHERE asset_id=?", vals + [user["username"], now(), aid])
    else:
        cur = conn.execute("INSERT INTO dorm_room_asset(" + ",".join(["room_no"] + fields) + ",create_by,create_time) VALUES(" +
                           ",".join("?" for _ in range(len(fields) + 1)) + ",?,?)",
                           [room_no] + vals + [user["username"], now()])
        aid = cur.lastrowid
    # 水/电台账项与房间可用状态双向联动
    if name in ("水", "电") and cat == "水电气":
        col = "water_available" if name == "水" else "power_available"
        conn.execute("UPDATE dorm_room SET %s=? WHERE room_no=?" % col, (1 if (used and status == "可用") else 0, room_no))
    audit(conn, user, "维护房间台账" if p.get("asset_id") else "新增房间台账", room_no, name)
    conn.commit()
    return {"asset_id": aid}


def delete_asset(conn, user, asset_id):
    require(user, "asset.write")
    r = conn.execute("SELECT room_no, asset_name FROM dorm_room_asset WHERE asset_id=?", (asset_id,)).fetchone()
    if not r:
        raise BizError("台账项不存在")
    conn.execute("DELETE FROM dorm_room_asset WHERE asset_id=?", (asset_id,))
    audit(conn, user, "删除房间台账", r["room_no"], r["asset_name"])
    conn.commit()


def apply_asset_template(conn, user, room_no, names=None):
    """按模板一键补齐房间台账项（已存在的自动跳过）"""
    require(user, "asset.write")
    if not conn.execute("SELECT 1 FROM dorm_room WHERE room_no=?", (room_no,)).fetchone():
        raise BizError("房间不存在")
    want = set(names or [t[0] for t in ASSET_TEMPLATE])
    core = {"水", "电", "燃气", "网络", "床"}
    r = conn.execute("SELECT bed_total FROM dorm_room WHERE room_no=?", (room_no,)).fetchone()
    n = 0
    for name, cat, qty, unit in ASSET_TEMPLATE:
        if name not in want:
            continue
        cur = conn.execute(
            """INSERT OR IGNORE INTO dorm_room_asset(room_no,asset_name,asset_category,qty,unit,is_used,asset_status,create_by,create_time)
               VALUES(?,?,?,?,?,?,?,?,?)""",
            (room_no, name, cat, r["bed_total"] if name == "床" else qty, unit,
             1 if name in core else 0, "可用", user["username"], now()))
        n += cur.rowcount
    audit(conn, user, "按模板补齐房间台账", room_no, "新增 %d 项" % n)
    conn.commit()
    return {"count": n}


def save_room_type(conn, user, p):
    """房间类型（标准间 / VIP 间等）维护：新增、改名、删除、排序、启用停用"""
    require(user, "space.write")
    action = p.get("action") or "add"
    val = str(p.get("value") or "").strip()
    old = str(p.get("old_value") or "").strip()
    if action == "add":
        if not (1 <= len(val) <= 30):
            raise BizError("类型名称须为 1–30 字")
        if conn.execute("SELECT 1 FROM sys_dict WHERE dict_code='D3' AND dict_value=?", (val,)).fetchone():
            raise BizError("该房间类型已存在")
        mx = conn.execute("SELECT COALESCE(MAX(sort_no),0) FROM sys_dict WHERE dict_code='D3'").fetchone()[0]
        conn.execute("INSERT INTO sys_dict(dict_code,dict_value,sort_no,is_enable) VALUES('D3',?,?,1)", (val, mx + 1))
    elif action == "rename":
        if not old or not (1 <= len(val) <= 30):
            raise BizError("原名称与新名称均不能为空")
        if conn.execute("SELECT 1 FROM sys_dict WHERE dict_code='D3' AND dict_value=?", (val,)).fetchone():
            raise BizError("新名称已存在")
        conn.execute("UPDATE sys_dict SET dict_value=? WHERE dict_code='D3' AND dict_value=?", (val, old))
        conn.execute("UPDATE dorm_room SET room_type=? WHERE room_type=?", (val, old))
    elif action == "delete":
        if val == "未配置":
            raise BizError("「未配置」为系统保留项，不可删除")
        n = conn.execute("SELECT COUNT(*) FROM dorm_room WHERE room_type=?", (val,)).fetchone()[0]
        if n:
            raise BizError("仍有 %d 间房使用该类型，请先调整房间类型" % n)
        conn.execute("DELETE FROM sys_dict WHERE dict_code='D3' AND dict_value=?", (val,))
    elif action == "sort":
        conn.execute("UPDATE sys_dict SET sort_no=? WHERE dict_code='D3' AND dict_value=?", (int(p.get("sort_no") or 0), val))
    elif action == "toggle":
        conn.execute("UPDATE sys_dict SET is_enable=? WHERE dict_code='D3' AND dict_value=?",
                     (0 if p.get("is_enable") in (0, "0", False, "false") else 1, val))
    else:
        raise BizError("不支持的维护操作")
    audit(conn, user, "维护房间类型", val, "%s %s" % (action, old))
    conn.commit()
    return {"ok": True}


# ---------------- 人员与入住 ----------------

def save_person(conn, user, p):
    require(user, "person.write")
    name = str(p.get("person_name") or "").strip()
    if not (2 <= len(name) <= 20) or "(" in name or "（" in name:
        raise BizError("姓名须为 2–20 字，且不含括号备注（备注请单独填写）")
    gender = p.get("gender")
    if gender not in ("男", "女"):
        raise BizError("性别须选择男或女")
    id_card = str(p.get("id_card") or "").strip().upper()
    if id_card:
        if not re.match(r"^\d{17}[\dX]$", id_card):
            raise BizError("身份证号须为 18 位")
        dup = conn.execute("SELECT person_id FROM dorm_person WHERE id_card=?", (id_card,)).fetchone()
        if dup and dup["person_id"] != p.get("person_id"):
            raise BizError("该身份证已建档，请直接选择该人员")
    mobile = str(p.get("mobile") or "").strip()
    if mobile and not re.match(r"^1\d{10}$", mobile):
        raise BizError("手机号须为 11 位且以 1 开头")
    fields = ["person_name", "gender", "company", "person_tag", "mobile", "id_card", "remark"]
    vals = [name, gender, p.get("company") or "", p.get("person_tag") or "", mobile, id_card or None, p.get("remark") or ""]
    pid = p.get("person_id")
    if pid:
        conn.execute("UPDATE dorm_person SET " + ", ".join(f + "=?" for f in fields) + " WHERE person_id=?", vals + [pid])
    else:
        cur = conn.execute(
            "INSERT INTO dorm_person(" + ",".join(fields) + ",person_status,create_time) VALUES(" + ",".join("?" for _ in fields) + ",'未入住',?)",
            vals + [now()],
        )
        pid = cur.lastrowid
    audit(conn, user, "保存人员档案", pid, name)
    conn.commit()
    return {"person_id": pid}


def check_room_available(conn, room_no, gender=None, bed_no=None):
    r = conn.execute("SELECT * FROM dorm_room WHERE room_no=?", (room_no,)).fetchone()
    if not r:
        raise BizError("房间不存在")
    if r["room_status"] != "正常":
        raise BizError("房间当前状态为「%s」，禁止安排入住" % r["room_status"])
    if not r["water_available"] or not r["power_available"]:
        raise BizError("房间水电不可用（水:%s / 电:%s），与入住安排冲突" % ("可用" if r["water_available"] else "不可用", "可用" if r["power_available"] else "不可用"))
    if gender and r["gender_limit"] in ("男", "女") and gender != r["gender_limit"]:
        raise BizError("该房间为%s寝，不能登记该人员" % r["gender_limit"])
    if bed_no:
        b = conn.execute("SELECT * FROM dorm_bed WHERE room_no=? AND bed_no=?", (room_no, bed_no)).fetchone()
        if not b:
            raise BizError("床位不存在")
        if b["bed_status"] != "空闲":
            raise BizError("该床位当前有人，请选择其他床位")
        occ = conn.execute("SELECT COUNT(*) FROM dorm_stay WHERE room_no=? AND bed_no=? AND (check_out_date IS NULL OR check_out_date='')", (room_no, bed_no)).fetchone()[0]
        if occ:
            raise BizError("该床位当前有人，请选择其他床位")
    return r


def save_stay(conn, user, p):
    require(user, "stay.write")
    pid = p.get("person_id")
    if not pid:
        # 支持表单内现场建档
        pr = save_person(conn, user, p)
        pid = pr["person_id"]
    person = conn.execute("SELECT * FROM dorm_person WHERE person_id=?", (pid,)).fetchone()
    if not person:
        raise BizError("人员档案不存在")
    room_no = str(p.get("room_no") or "").strip()
    bed_no = p.get("bed_no")
    if bed_no is None or bed_no == "":
        raise BizError("请选择床位序号")
    bed_no = int(bed_no)
    check_room_available(conn, room_no, person["gender"], bed_no)
    ci = parse_date(p.get("check_in_date") or today(), "入住日期")
    if ci > today():
        raise BizError("日期不能选择未来时间")
    co = parse_date(p.get("check_out_date"), "退宿日期")
    if co and co < ci:
        raise BizError("退宿日期不能早于入住日期")
    if co and co > today():
        raise BizError("日期不能选择未来时间")
    company = p.get("company") or person["company"]
    conn.execute(
        """INSERT INTO dorm_stay(person_id,person_name,company,room_no,bed_no,check_in_date,check_out_date,
           stay_status,stay_type,leave_reason,remark,create_by,create_time) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (pid, person["person_name"], company, room_no, bed_no, ci, co,
         "已退宿" if co else "在住", p.get("stay_type") or "新入住", p.get("leave_reason") or "",
         p.get("remark") or "", user["username"], now()),
    )
    recalc_beds(conn)
    audit(conn, user, "入住登记", "%s-%s" % (room_no, bed_no), person["person_name"] + " / " + ci)
    conn.commit()
    return {"room_no": room_no, "bed_no": bed_no}


def check_out(conn, user, stay_id, p):
    require(user, "stay.write")
    s = conn.execute("SELECT * FROM dorm_stay WHERE stay_id=?", (stay_id,)).fetchone()
    if not s:
        raise BizError("入住记录不存在")
    if s["check_out_date"]:
        raise BizError("该记录已办理退宿")
    co = parse_date(p.get("check_out_date") or today(), "退宿日期")
    if co < s["check_in_date"]:
        raise BizError("退宿日期不能早于入住日期")
    if co > today():
        raise BizError("日期不能选择未来时间")
    reason = p.get("leave_reason")
    if reason not in get_dict(conn, "D5"):
        raise BizError("请选择退宿原因")
    conn.execute(
        "UPDATE dorm_stay SET check_out_date=?, stay_status='已退宿', leave_reason=?, bill_days=?, remark=? WHERE stay_id=?",
        (co, reason, (date.fromisoformat(co) - date.fromisoformat(s["check_in_date"])).days, p.get("remark") or s["remark"], stay_id),
    )
    recalc_beds(conn)
    audit(conn, user, "退宿登记", stay_id, "%s / %s / %s" % (s["person_name"], co, reason))
    conn.commit()


def transfer(conn, user, p):
    require(user, "stay.write")
    ttype = p.get("transfer_type") or "个人"
    to_room = str(p.get("to_room_no") or "").strip()
    tdate = parse_date(p.get("transfer_date") or today(), "调宿日期")
    if tdate > today():
        raise BizError("日期不能选择未来时间")
    ids = p.get("stay_ids") or ([p["stay_id"]] if p.get("stay_id") else [])
    if not ids:
        raise BizError("请选择在住人员")
    stays = []
    for sid in ids:
        s = conn.execute("SELECT * FROM dorm_stay WHERE stay_id=?", (sid,)).fetchone()
        if not s or s["check_out_date"]:
            raise BizError("所选记录不是有效在住记录")
        stays.append(s)
    to_beds = [int(x) for x in (p.get("to_bed_nos") or [])]
    if len(to_beds) != len(stays):
        raise BizError("新床位数量必须与所选人数一致")
    if len(set(to_beds)) != len(to_beds):
        raise BizError("新床位不能重复")
    first_gender = conn.execute("SELECT gender FROM dorm_person WHERE person_id=?", (stays[0]["person_id"],)).fetchone()["gender"]
    check_room_available(conn, to_room, first_gender)
    for b in to_beds:
        check_room_available(conn, to_room, None, b)
    for s, b in zip(stays, to_beds):
        conn.execute("UPDATE dorm_stay SET check_out_date=?, stay_status='已退宿', leave_reason='调宿' WHERE stay_id=?", (tdate, s["stay_id"]))
        conn.execute(
            """INSERT INTO dorm_stay(person_id,person_name,company,room_no,bed_no,check_in_date,stay_status,stay_type,remark,create_by,create_time)
               VALUES(?,?,?,?,?,?,'在住','调宿迁入',?,?,?)""",
            (s["person_id"], s["person_name"], s["company"], to_room, b, tdate, p.get("remark") or "", user["username"], now()),
        )
        conn.execute(
            """INSERT INTO dorm_transfer(person_id,transfer_type,from_room_no,from_bed_no,to_room_no,to_bed_no,
               transfer_date,transfer_reason,remark,create_by,create_time) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
            (s["person_id"], ttype, s["room_no"], s["bed_no"], to_room, b, tdate,
             p.get("transfer_reason") or "", p.get("remark") or "", user["username"], now()),
        )
    recalc_beds(conn)
    audit(conn, user, "调宿登记", to_room, "人数=%d / 日期=%s" % (len(stays), tdate))
    conn.commit()
    return {"count": len(stays), "to_room_no": to_room}


# ---------------- 月度用电人工填报与审核 ----------------

def open_billing_period(conn, user, p):
    """管理员统一建表下发电费/用电填报账期"""
    require(user, "utility.audit")
    ym = str(p.get("bill_month") or "").strip()
    start, end = month_bounds(ym)
    price = float(p.get("unit_price") or 0)
    share = float(p.get("share_rate") or 0)
    water_price = float(p.get("water_price") or 0)
    if price <= 0:
        raise BizError("住宿水电单价须大于 0")
    if water_price < 0:
        raise BizError("用水单价不能为负数")
    exists = conn.execute("SELECT * FROM dorm_utility_bill WHERE bill_month=?", (ym,)).fetchone()
    if exists and exists["bill_status"] != "草稿":
        raise BizError("该账期已完成结算，请勿重复制单")
    if exists:
        conn.execute("UPDATE dorm_utility_bill SET unit_price=?,share_rate=?,water_price=?,due_date=? WHERE bill_id=?",
                     (price, share, water_price, p.get("due_date") or "", exists["bill_id"]))
        bid = exists["bill_id"]
    else:
        cur = conn.execute(
            "INSERT INTO dorm_utility_bill(bill_month,unit_price,share_rate,water_price,bill_status,due_date,create_by,create_time) VALUES(?,?,?,?,'草稿',?,?,?)",
            (ym, price, share, water_price, p.get("due_date") or "", user["username"], now()),
        )
        bid = cur.lastrowid
    audit(conn, user, "下发月度账期", ym, "单价=%s 公摊=%s 用水单价=%s 截止=%s" % (price, share, water_price, p.get("due_date") or ""))
    conn.commit()
    return {"bill_id": bid}


def save_electric_report(conn, user, p):
    """填报人按宿舍人工填报月度用电量；管理员建表后统一回填"""
    require(user, "utility.fill")
    ym = str(p.get("bill_month") or "").strip()
    month_bounds(ym)
    rooms = p.get("items") or [{"room_no": p.get("room_no"), "kwh": p.get("kwh"), "remark": p.get("remark")}]
    cnt = 0
    for item in rooms:
        room_no = str(item.get("room_no") or "").strip()
        if not conn.execute("SELECT 1 FROM dorm_room WHERE room_no=?", (room_no,)).fetchone():
            raise BizError("房间 %s 不存在" % room_no)
        try:
            kwh = float(item.get("kwh") or 0)
        except (TypeError, ValueError):
            raise BizError("用电量须为数字")
        if kwh < 0:
            raise BizError("用电量不能为负数")
        old = conn.execute("SELECT * FROM dorm_electric_report WHERE bill_month=? AND room_no=?", (ym, room_no)).fetchone()
        if old and old["status"] == "已通过":
            raise BizError("%s 房间 %s 用电填报已审核通过，不可修改" % (ym, room_no))
        if old:
            conn.execute(
                """UPDATE dorm_electric_report SET kwh=?,remark=?,reporter=?,report_time=?,status='待审核',reviewer=NULL,review_time=NULL,review_note=NULL
                   WHERE report_id=?""",
                (kwh, item.get("remark") or "", user["username"], now(), old["report_id"]),
            )
        else:
            conn.execute(
                """INSERT INTO dorm_electric_report(bill_month,room_no,kwh,remark,reporter,report_time,status)
                   VALUES(?,?,?,?,?,?,'待审核')""",
                (ym, room_no, kwh, item.get("remark") or "", user["username"], now()),
            )
        cnt += 1
    audit(conn, user, "填报月度用电", ym, "房间数=%d" % cnt)
    conn.commit()
    return {"count": cnt}


def save_water_report(conn, user, p):
    """填报人按宿舍人工填报月度用水量（m³）；管理员建表后统一回填"""
    require(user, "utility.fill")
    ym = str(p.get("bill_month") or "").strip()
    month_bounds(ym)
    rooms = p.get("items") or [{"room_no": p.get("room_no"), "m3": p.get("m3"), "remark": p.get("remark")}]
    cnt = 0
    for item in rooms:
        room_no = str(item.get("room_no") or "").strip()
        if not conn.execute("SELECT 1 FROM dorm_room WHERE room_no=?", (room_no,)).fetchone():
            raise BizError("房间 %s 不存在" % room_no)
        try:
            m3 = float(item.get("m3") or 0)
        except (TypeError, ValueError):
            raise BizError("用水量须为数字")
        if m3 < 0:
            raise BizError("用水量不能为负数")
        old = conn.execute("SELECT * FROM dorm_water_report WHERE bill_month=? AND room_no=?", (ym, room_no)).fetchone()
        if old and old["status"] == "已通过":
            raise BizError("%s 房间 %s 用水填报已审核通过，不可修改" % (ym, room_no))
        if old:
            conn.execute(
                """UPDATE dorm_water_report SET m3=?,remark=?,reporter=?,report_time=?,status='待审核',reviewer=NULL,review_time=NULL,review_note=NULL
                   WHERE report_id=?""",
                (m3, item.get("remark") or "", user["username"], now(), old["report_id"]),
            )
        else:
            conn.execute(
                """INSERT INTO dorm_water_report(bill_month,room_no,m3,remark,reporter,report_time,status)
                   VALUES(?,?,?,?,?,?,'待审核')""",
                (ym, room_no, m3, item.get("remark") or "", user["username"], now()),
            )
        cnt += 1
    audit(conn, user, "填报月度用水", ym, "房间数=%d" % cnt)
    conn.commit()
    return {"count": cnt}


def review_utility_report(conn, user, p):
    """统一审核用电/用水填报：单条通过/驳回，或批量一键通过"""
    require(user, "utility.audit")
    kind = "water" if p.get("kind") == "water" else "electric"
    table = "dorm_water_report" if kind == "water" else "dorm_electric_report"
    label = "用水" if kind == "water" else "用电"
    approve = bool(p.get("approve"))
    ids = p.get("report_ids") or ([p["report_id"]] if p.get("report_id") else [])
    ids = [int(x) for x in ids if x not in (None, "")]
    if not ids:
        raise BizError("请选择要审核的记录")
    note = p.get("review_note") or ""
    if not approve and not note.strip():
        raise BizError("驳回时请填写原因")
    status = "已通过" if approve else "已驳回"
    cnt = 0
    for rid in ids:
        r = conn.execute("SELECT * FROM dorm_water_report WHERE report_id=?", (rid,)).fetchone() if kind == "water" else conn.execute("SELECT * FROM dorm_electric_report WHERE report_id=?", (rid,)).fetchone()
        if not r or r["status"] != "待审核":
            continue
        conn.execute(
            "UPDATE %s SET status=?,reviewer=?,review_time=?,review_note=? WHERE report_id=?" % table,
            (status, user["username"], now(), note, rid),
        )
        audit(conn, user, "审核%s填报%s" % (label, "通过" if approve else "驳回"), rid,
              "%s/%s %s" % (r["bill_month"], r["room_no"], note))
        cnt += 1
    conn.commit()
    if cnt == 0:
        raise BizError("所选记录不存在或已审核")
    return {"count": cnt}


def review_electric_report(conn, user, p):
    return review_utility_report(conn, user, dict(p, kind="electric"))


def build_bill_details(conn, user, ym, import_approved_kwh=True):
    """按入住/退宿与账期交集算计费天数；已审核的用电量/用水量一并带入明细与费用"""
    require(user, "utility.audit")
    start, end = month_bounds(ym)
    bill = conn.execute("SELECT * FROM dorm_utility_bill WHERE bill_month=?", (ym,)).fetchone()
    if not bill:
        raise BizError("请先下发该账期（设置单价与公摊费率）")
    if bill["bill_status"] != "草稿":
        raise BizError("该账期已确认，需撤销确认后才能重新生成")
    kwh_map, m3_map = {}, {}
    if import_approved_kwh:
        for r in conn.execute("SELECT room_no,kwh FROM dorm_electric_report WHERE bill_month=? AND status='已通过'", (ym,)):
            kwh_map[r["room_no"]] = float(r["kwh"] or 0)
        for r in conn.execute("SELECT room_no,m3 FROM dorm_water_report WHERE bill_month=? AND status='已通过'", (ym,)):
            m3_map[r["room_no"]] = float(r["m3"] or 0)
    water_price = float(bill["water_price"] or 0)
    stays = []
    for s in conn.execute("""SELECT s.*,p.id_card FROM dorm_stay s LEFT JOIN dorm_person p ON p.person_id=s.person_id
                             WHERE s.check_in_date<=? AND (s.check_out_date IS NULL OR s.check_out_date='' OR s.check_out_date>=?)
                             ORDER BY s.room_no, s.bed_no""", (end.isoformat(), start.isoformat())):
        a = max(date.fromisoformat(s["check_in_date"]), start)
        b = min(date.fromisoformat(s["check_out_date"]) if s["check_out_date"] else end, end)
        days = max(0, (b - a).days + 1)
        if days > 0:
            stays.append(dict(s, days=days))
    room_cnt = {}
    for s in stays:
        room_cnt[s["room_no"]] = room_cnt.get(s["room_no"], 0) + 1
    conn.execute("DELETE FROM dorm_utility_detail WHERE bill_id=?", (bill["bill_id"],))
    total_days = 0
    total_amount = 0.0
    total_kwh = 0.0
    total_m3 = 0.0
    for s in stays:
        rn, days = s["room_no"], s["days"]
        uf = round(float(bill["unit_price"]) * days, 2)
        sf = round(float(bill["share_rate"]) * days, 2)
        kwh = kwh_map.get(rn, 0)
        m3 = m3_map.get(rn, 0)
        wf = round(water_price * m3 / room_cnt[rn], 2) if water_price and room_cnt[rn] else 0
        fee = round(uf + sf + wf, 2)
        conn.execute(
            """INSERT INTO dorm_utility_detail(bill_id,room_no,person_id,person_name,company,bill_days,
               utility_fee,share_fee,water_fee,total_fee,adjust_flag,kwh,m3,remark)
               VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?)""",
            (bill["bill_id"], rn, s["person_id"], s["person_name"], s["company"], days,
             uf, sf, wf, fee, kwh, m3, s["remark"] or ""),
        )
        total_days += days
        total_amount += fee
        total_kwh += kwh
        total_m3 += m3
    room_sub = {}
    for r in conn.execute("SELECT room_no, SUM(total_fee) AS s FROM dorm_utility_detail WHERE bill_id=? GROUP BY room_no", (bill["bill_id"],)):
        room_sub[r["room_no"]] = round(r["s"], 2)
    for rn, val in room_sub.items():
        conn.execute("UPDATE dorm_utility_detail SET room_subtotal=? WHERE bill_id=? AND room_no=?", (val, bill["bill_id"], rn))
    conn.execute("UPDATE dorm_utility_bill SET total_days=?, total_amount=?, total_kwh=?, total_m3=? WHERE bill_id=?",
                 (total_days, round(total_amount, 2), round(total_kwh, 2), round(total_m3, 2), bill["bill_id"]))
    audit(conn, user, "生成水电明细", ym, "审核通过用电 %d 间 / 用水 %d 间" % (len(kwh_map), len(m3_map)))
    conn.commit()


def update_detail_days(conn, user, detail_id, days):
    require(user, "utility.audit")
    d = conn.execute("SELECT * FROM dorm_utility_detail WHERE detail_id=?", (detail_id,)).fetchone()
    if not d:
        raise BizError("明细不存在")
    bill = conn.execute("SELECT * FROM dorm_utility_bill WHERE bill_id=?", (d["bill_id"],)).fetchone()
    if bill["bill_status"] != "草稿":
        raise BizError("账单已确认，请先撤销确认")
    start, end = month_bounds(bill["bill_month"])
    days = int(days)
    if days < 0 or days > (end - start).days + 1:
        raise BizError("计费天数超出账期范围，请核实")
    uf = round(float(bill["unit_price"]) * days, 2)
    sf = round(float(bill["share_rate"]) * days, 2)
    wf = float(d["water_fee"] or 0)
    conn.execute("UPDATE dorm_utility_detail SET bill_days=?,utility_fee=?,share_fee=?,water_fee=?,total_fee=?,adjust_flag=1 WHERE detail_id=?",
                 (days, uf, sf, wf, round(uf + sf + wf, 2), detail_id))
    for r in conn.execute("SELECT room_no, SUM(total_fee) AS s FROM dorm_utility_detail WHERE bill_id=? GROUP BY room_no", (bill["bill_id"],)):
        conn.execute("UPDATE dorm_utility_detail SET room_subtotal=? WHERE bill_id=? AND room_no=?", (round(r["s"], 2), bill["bill_id"], r["room_no"]))
    tot = conn.execute("SELECT SUM(bill_days) d, SUM(total_fee) a, SUM(kwh) k, SUM(m3) m FROM dorm_utility_detail WHERE bill_id=?", (bill["bill_id"],)).fetchone()
    conn.execute("UPDATE dorm_utility_bill SET total_days=?,total_amount=?,total_kwh=?,total_m3=? WHERE bill_id=?",
                 (tot["d"] or 0, round(tot["a"] or 0, 2), round(tot["k"] or 0, 2), round(tot["m"] or 0, 2), bill["bill_id"]))
    audit(conn, user, "手工调整计费天数", detail_id, "天数=%d" % days)
    conn.commit()


def set_bill_status(conn, user, bill_id, status):
    require(user, "utility.audit")
    if status not in ("草稿", "已确认", "已归档"):
        raise BizError("账单状态不合法")
    b = conn.execute("SELECT * FROM dorm_utility_bill WHERE bill_id=?", (bill_id,)).fetchone()
    if not b:
        raise BizError("账单不存在")
    if status == "已确认":
        if conn.execute("SELECT COUNT(*) FROM dorm_utility_detail WHERE bill_id=?", (bill_id,)).fetchone()[0] == 0:
            raise BizError("请先生成明细再确认账单")
        conn.execute("UPDATE dorm_utility_bill SET bill_status=?,confirm_by=?,confirm_time=? WHERE bill_id=?",
                     (status, user["username"], now(), bill_id))
    else:
        conn.execute("UPDATE dorm_utility_bill SET bill_status=? WHERE bill_id=?", (status, bill_id))
    audit(conn, user, "变更账单状态", b["bill_month"], status)
    conn.commit()


# ---------------- 维修登记与时限 ----------------

def save_repair(conn, user, p):
    require(user, "repair.write")
    room_no = str(p.get("room_no") or "").strip()
    if not conn.execute("SELECT 1 FROM dorm_room WHERE room_no=?", (room_no,)).fetchone():
        raise BizError("房间不存在")
    category = p.get("category")
    if category not in get_dict(conn, "D8"):
        raise BizError("请选择维修大类")
    problem = str(p.get("problem") or "").strip()
    if not problem:
        raise BizError("请填写问题描述")
    util_status = p.get("utility_status") or "正常"
    if util_status not in get_dict(conn, "D9"):
        raise BizError("水电可用状态不合法")
    rid = p.get("repair_id")
    if rid:
        old = conn.execute("SELECT * FROM dorm_repair WHERE repair_id=?", (rid,)).fetchone()
        if not old:
            raise BizError("维修单不存在")
        ts = now()
        dl, h = repair_deadline(conn, category, old["create_time"])
        status = p.get("status") or old["status"]
        if status in ("已完成", "已关闭"):
            require(user, "repair.close")
        conn.execute(
            """UPDATE dorm_repair SET room_no=?,category=?,urgency=?,utility_status=?,problem=?,status=?,limit_hours=?,deadline=?,
               handler=?,result=?,finish_time=?,close_time=? WHERE repair_id=?""",
            (room_no, category, p.get("urgency") or "一般", util_status, problem, status, float(p.get("limit_hours") or h), dl,
             p.get("handler") or "", p.get("result") or "",
             ts if status == "已完成" else old["finish_time"],
             ts if status == "已关闭" else old["close_time"], rid),
        )
    else:
        ts = now()
        dl, h = repair_deadline(conn, category, ts)
        limit_h = float(p.get("limit_hours") or h)
        if limit_h <= 0:
            raise BizError("处理时限须大于 0 小时")
        if p.get("custom_deadline"):
            try:
                dl = datetime.strptime(p["custom_deadline"], "%Y-%m-%d %H:%M").strftime("%Y-%m-%d %H:%M:%S")
            except ValueError:
                raise BizError("自定义截止时间格式不正确")
        conn.execute(
            """INSERT INTO dorm_repair(room_no,category,urgency,utility_status,problem,status,limit_hours,deadline,overdue,handler,result,reporter,create_time)
               VALUES(?,?,?,?,?,'待处理',?,?,0,?,?,?,?)""",
            (room_no, category, p.get("urgency") or "一般", util_status, problem, limit_h, dl,
             p.get("handler") or "", p.get("result") or "", user["username"], ts),
        )
        rid = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
    refresh_overdue(conn)
    refresh_repair_effects(conn)
    recalc_beds(conn)
    audit(conn, user, "保存维修单", rid, "%s / %s / %s" % (room_no, category, util_status))
    conn.commit()
    return {"repair_id": rid}


def refresh_overdue(conn):
    t = now()
    conn.execute("UPDATE dorm_repair SET overdue=CASE WHEN status IN ('待处理','处理中') AND deadline<? THEN 1 ELSE 0 END", (t,))


def close_repair(conn, user, repair_id, p):
    require(user, "repair.close")
    status = p.get("status") or "已完成"
    if status not in ("已完成", "已关闭"):
        raise BizError("结单状态须为已完成或已关闭")
    r = conn.execute("SELECT * FROM dorm_repair WHERE repair_id=?", (repair_id,)).fetchone()
    if not r:
        raise BizError("维修单不存在")
    ts = now()
    conn.execute("UPDATE dorm_repair SET status=?,handler=?,result=?,finish_time=?,close_time=? WHERE repair_id=?",
                 (status, p.get("handler") or r["handler"] or user["display_name"], p.get("result") or "",
                  ts if status == "已完成" else r["finish_time"], ts if status == "已关闭" else r["close_time"], repair_id))
    refresh_overdue(conn)
    refresh_repair_effects(conn)
    recalc_beds(conn)
    audit(conn, user, "维修结单", repair_id, status)
    conn.commit()


# ---------------- 字典、配置、账号 ----------------

def save_dict_item(conn, user, p):
    require(user, "dict.write")
    code, val = str(p.get("dict_code") or "").strip(), str(p.get("dict_value") or "").strip()
    if not code or not val:
        raise BizError("字典编码与取值不能为空")
    if p.get("delete"):
        conn.execute("DELETE FROM sys_dict WHERE dict_code=? AND dict_value=?", (code, val))
    else:
        conn.execute("INSERT OR REPLACE INTO sys_dict(dict_code,dict_value,sort_no,is_enable) VALUES(?,?,?,1)",
                     (code, val, int(p.get("sort_no") or 99)))
    audit(conn, user, "字典维护", code, val)
    conn.commit()


def save_config(conn, user, p):
    require(user, "config.write")
    items = p.get("items") or {p["cfg_key"]: p["cfg_value"]}
    for k, v in items.items():
        if k.startswith("repair_hours_") or k == "repair_default_hours":
            try:
                f = float(v)
                if f <= 0:
                    raise ValueError()
            except (TypeError, ValueError):
                raise BizError("处理时限必须为大于 0 的数字")
        conn.execute("UPDATE sys_config SET cfg_value=? WHERE cfg_key=?", (str(v), k))
    refresh_overdue(conn)
    audit(conn, user, "修改系统参数", "", json.dumps(items, ensure_ascii=False))
    conn.commit()


def save_user(conn, user, p):
    require(user, "user.write")
    uname = str(p.get("username") or "").strip()
    if not re.match(r"^[a-zA-Z0-9_.-]{3,30}$", uname):
        raise BizError("登录账号须为 3–30 位字母、数字、下划线、点或连字符")
    role = p.get("role")
    if role not in ROLES:
        raise BizError("角色不合法")
    uid = p.get("user_id")
    if uid:
        conn.execute("UPDATE sys_user SET display_name=?,role=?,enabled=? WHERE user_id=?",
                     (p.get("display_name") or uname, role, 1 if p.get("enabled", 1) else 0, uid))
    else:
        pwd = p.get("password") or "123456"
        if len(pwd) < 6:
            raise BizError("初始密码至少 6 位")
        conn.execute("INSERT INTO sys_user(username,display_name,role,password_hash,enabled,create_time) VALUES(?,?,?,?,1,?)",
                     (uname, p.get("display_name") or uname, role, hash_pw(pwd), now()))
    audit(conn, user, "账号授权", uname, ROLES[role])
    conn.commit()


def reset_user_password(conn, user, uid, password):
    require(user, "user.write")
    if not password or len(password) < 6:
        raise BizError("新密码至少 6 位")
    r = conn.execute("SELECT username FROM sys_user WHERE user_id=?", (uid,)).fetchone()
    if not r:
        raise BizError("账号不存在")
    conn.execute("UPDATE sys_user SET password_hash=? WHERE user_id=?", (hash_pw(password), uid))
    audit(conn, user, "重置密码", r["username"])
    conn.commit()


def toggle_user(conn, user, uid, enabled):
    require(user, "user.write")
    if uid == user["user_id"]:
        raise BizError("不能停用当前登录账号")
    conn.execute("UPDATE sys_user SET enabled=? WHERE user_id=?", (1 if enabled else 0, uid))
    audit(conn, user, "启用/停用账号", uid, "启用" if enabled else "停用")
    conn.commit()


def clear_demo_data(conn, user):
    require(user, "system.reset")
    for t in ["dorm_utility_detail", "dorm_utility_bill", "dorm_electric_report", "dorm_repair",
              "dorm_transfer", "dorm_stay", "dorm_person", "dorm_bed", "dorm_room_asset", "dorm_room"]:
        conn.execute("DELETE FROM " + t)
    conn.execute("UPDATE sys_config SET cfg_value='0' WHERE cfg_key='demo_seeded'")
    audit(conn, user, "清空全部业务数据", "")
    conn.commit()


# ---------------- 统计与查询 ----------------

def dashboard(conn, user):
    rooms = rows_to_list(conn.execute(
        """SELECT r.*, a.area_name, a.area_code, f.floor_name, f.floor_no AS floor_no
           FROM dorm_room r LEFT JOIN dorm_area a ON a.area_id=r.area_id
           LEFT JOIN dorm_floor f ON f.floor_id=r.floor_id ORDER BY r.room_no"""))
    total_beds = sum(r["bed_total"] for r in rooms)
    occupied = sum(r["occupied"] for r in rooms)
    available = total_beds - occupied
    rate = round(occupied * 100.0 / total_beds, 1) if total_beds else 0.0
    target = float(get_config(conn).get("target_occupancy_rate") or 80)
    target_beds = int(round(total_beds * target / 100.0))
    refresh_overdue(conn)
    active_repairs = rows_to_list(conn.execute(
        "SELECT * FROM dorm_repair WHERE status IN ('待处理','处理中') ORDER BY overdue DESC, deadline ASC"))
    pending_reports = (conn.execute("SELECT COUNT(*) FROM dorm_electric_report WHERE status='待审核'").fetchone()[0]
                       + conn.execute("SELECT COUNT(*) FROM dorm_water_report WHERE status='待审核'").fetchone()[0])
    by_floor = {}
    by_area = {}
    for r in rooms:
        f = r["floor"]
        d = by_floor.setdefault(f, {"floor": f, "rooms": 0, "beds": 0, "occupied": 0, "available": 0, "repair_rooms": 0})
        d["rooms"] += 1
        d["beds"] += r["bed_total"]
        d["occupied"] += r["occupied"]
        d["available"] += r["available"]
        if r["room_status"] == "维修中":
            d["repair_rooms"] += 1
        k = r["area_id"] or 0
        a = by_area.setdefault(k, {"area_id": k, "area_name": r["area_name"] or "未归档",
                                   "rooms": 0, "beds": 0, "occupied": 0, "available": 0, "repair_rooms": 0})
        a["rooms"] += 1
        a["beds"] += r["bed_total"]
        a["occupied"] += r["occupied"]
        a["available"] += r["available"]
        if r["room_status"] == "维修中":
            a["repair_rooms"] += 1
    return {
        "summary": {
            "room_total": len(rooms), "room_in_use": sum(1 for r in rooms if r["occupied"] > 0),
            "bed_total": total_beds, "occupied": occupied, "available": available,
            "occupancy_rate": rate, "target_rate": target, "target_beds": target_beds,
            "target_gap": target_beds - occupied,
            "repair_open": len(active_repairs), "repair_overdue": sum(1 for r in active_repairs if r["overdue"]),
            "pending_reports": pending_reports,
            "person_total": conn.execute("SELECT COUNT(*) FROM dorm_person").fetchone()[0],
        },
        "by_floor": list(by_floor.values()),
        "by_area": sorted(by_area.values(), key=lambda x: x["area_id"] or 0),
        "rooms": rooms,
        "active_repairs": active_repairs,
    }


def statistics(conn, user):
    dash = dashboard(conn, user)
    companies = rows_to_list(conn.execute(
        """SELECT s.company, COUNT(DISTINCT s.person_id) AS persons, COUNT(*) AS records
           FROM dorm_stay s WHERE (s.check_out_date IS NULL OR s.check_out_date='')
           GROUP BY s.company ORDER BY persons DESC"""))
    months = rows_to_list(conn.execute(
        """SELECT substr(check_in_date,1,7) AS ym, SUM(CASE WHEN stay_type!='调宿迁入' THEN 1 ELSE 0 END) AS check_ins
           FROM dorm_stay GROUP BY substr(check_in_date,1,7) ORDER BY ym DESC LIMIT 12"""))
    outs = rows_to_list(conn.execute(
        """SELECT substr(check_out_date,1,7) AS ym, COUNT(*) AS check_outs FROM dorm_stay
           WHERE check_out_date IS NOT NULL AND check_out_date!='' GROUP BY substr(check_out_date,1,7) ORDER BY ym DESC LIMIT 12"""))
    om = {r["ym"]: r["check_outs"] for r in outs}
    for r in months:
        r["check_outs"] = om.get(r["ym"], 0)
    repair_stats = conn.execute(
        """SELECT COUNT(*) AS total,
           SUM(CASE WHEN status IN ('已完成','已关闭') THEN 1 ELSE 0 END) AS finished,
           SUM(CASE WHEN overdue=1 THEN 1 ELSE 0 END) AS overdue,
           SUM(CASE WHEN status IN ('已完成','已关闭') AND overdue=0 THEN 1 ELSE 0 END) AS on_time
           FROM dorm_repair""").fetchone()
    return {"summary": dash["summary"], "companies": companies, "months": months,
            "repair_stats": dict(repair_stats),
            "bills": rows_to_list(conn.execute("SELECT * FROM dorm_utility_bill ORDER BY bill_month DESC"))}


# ---------------- CSV / XLSX 导入导出 ----------------

def export_csv(headers, data, fields=None):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(headers)
    keys = fields or headers
    for r in data:
        w.writerow([r.get(k, "") if isinstance(r, dict) else r for k in keys])
    return "\ufeff" + buf.getvalue()


def import_rooms_csv(conn, user, text):
    require(user, "import.data")
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    cnt = 0
    for row in reader:
        rn = (row.get("房间号") or row.get("room_no") or "").strip()
        if not rn:
            continue
        save_room(conn, user, {
            "room_no": rn,
            "bed_total": int(row.get("床位数") or row.get("bed_total") or 4),
            "room_type": row.get("房间类型") or "标准间",
            "gender_limit": row.get("性别限制") or "不限",
            "room_status": row.get("房间状态") or "正常",
            "wifi_ssid": row.get("无线名称") or "",
            "wifi_pwd": row.get("无线密码") or "",
            "remark": row.get("房间说明") or "",
        })
        cnt += 1
    return cnt


def import_stays_csv(conn, user, text):
    """导入一人一行的入住台账 CSV：姓名,性别,劳务公司,房间号,床位序号,入住日期,退宿日期,人员编号,手机号,身份证号,备注"""
    require(user, "import.data")
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    cnt = 0
    for row in reader:
        name = (row.get("姓名") or "").strip()
        if not name:
            continue
        gender = (row.get("性别") or "男").strip()
        comp = (row.get("劳务公司") or "").strip()
        p = conn.execute("SELECT person_id FROM dorm_person WHERE person_name=? AND gender=? AND company=?", (name, gender, comp)).fetchone()
        if p:
            pid = p["person_id"]
        else:
            pid = save_person(conn, user, {
                "person_name": name, "gender": gender, "company": comp,
                "person_tag": (row.get("人员编号") or "").strip(),
                "mobile": (row.get("手机号") or "").strip(),
                "id_card": (row.get("身份证号") or "").strip(),
                "remark": (row.get("人员备注") or "").strip(),
            })["person_id"]
        save_stay(conn, user, {
            "person_id": pid, "room_no": (row.get("房间号") or "").strip(),
            "bed_no": int(row.get("床位序号") or 1),
            "check_in_date": (row.get("入住日期") or today()).strip(),
            "check_out_date": (row.get("退宿日期") or "").strip(),
            "remark": (row.get("备注") or "").strip(),
        })
        cnt += 1
    return cnt


def import_electric_csv(conn, user, text):
    """批量导入月度用电填报：账期,房间号,用电量,备注（兼容导出表头与 kWh 列名）"""
    require(user, "utility.fill")
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    groups = {}
    for row in reader:
        ym = _pick(row, "账期", "bill_month")
        rn = _pick(row, "房间号", "room_no")
        if not ym or not rn:
            continue
        groups.setdefault(ym, []).append({
            "room_no": rn,
            "kwh": _pick(row, "用电量", "本月用电量(kWh)", "kwh", default="0"),
            "remark": _pick(row, "备注", "remark"),
        })
    cnt = 0
    for ym, items in groups.items():
        cnt += save_electric_report(conn, user, {"bill_month": ym, "items": items})["count"]
    return cnt


# ---------------- 通用 CSV 导入与批量调整 ----------------

EXPORT_TEMPLATES = {
    "rooms": "房间号,区域,楼层,房间类型,居住属性,床位数,房间状态,水可用,电可用,无线名称,无线密码,房间说明",
    "space": "区域,区域编码,楼层,房间号,房间类型,居住属性,人数上限,房间状态,水,电,无线名称,无线密码,说明",
    "assets": "房间号,台账项,分类,规格,数量,单位,是否配置使用,状态,配置日期,备注",
    "stays": "记录ID,人员ID,姓名,性别,劳务公司,房间号,床位序号,入住日期,退宿日期,备注",
    "persons": "人员ID,姓名,性别,劳务公司,人员编号,手机号,身份证号,备注",
    "electric": "账期,房间号,用电量,备注",
    "water": "账期,房间号,用水量,备注",
    "repairs": "维修ID,房间号,大类,紧急程度,水电状态,问题描述,状态,处理人,处理结果",
    "bills": "账期,房间号,姓名,计费天数,用电量,用水量",
}


def _pick(row, *keys, default=""):
    for k in keys:
        if k in row and str(row[k]).strip() != "":
            return str(row[k]).strip()
    return default


def _flag(v, default=1):
    s = str(v).strip().lower()
    if s in ("0", "否", "不", "false", "无", "✗", "停用", "不可用", "未配置"):
        return 0
    if s in ("1", "是", "启用", "可用", "true", "✓", "使用", "已配置"):
        return 1
    return default


def _area_floor_by_name(conn, area_name, floor_name):
    area_id, floor_id = None, None
    if area_name:
        a = conn.execute("SELECT area_id FROM dorm_area WHERE area_name=? OR area_code=?", (area_name, area_name)).fetchone()
        if not a:
            cur = conn.execute(
                "INSERT INTO dorm_area(area_name,area_code,area_type,sort_no,is_enable,create_by,create_time) VALUES(?,?,'工厂',99,1,'import',?)",
                (area_name, "", now()))
            area_id = cur.lastrowid
        else:
            area_id = a["area_id"]
    m = re.search(r"\d+", str(floor_name or ""))
    fl = int(m.group()) if m else None
    if area_id and fl and 1 <= fl <= 99:
        floor_id = _floor_of_area(conn, area_id, fl)
    return area_id, floor_id


def _import_one(conn, user, kind, row):
    if kind in ("rooms", "space"):
        rn = _pick(row, "房间号", "room_no")
        if not rn:
            return False
        area_name = _pick(row, "区域", "area_name")
        floor_name = _pick(row, "楼层", "floor_name")
        aid, fid = _area_floor_by_name(conn, area_name, floor_name)
        p = {
            "room_no": rn,
            "bed_total": _pick(row, "床位数", "人数上限", "bed_total", default="0"),
            "room_type": _pick(row, "房间类型", "room_type", default="标准间"),
            "gender_limit": _pick(row, "居住属性", "性别限制", "gender_limit", default="不限"),
            "room_status": _pick(row, "房间状态", "room_status", default="正常"),
            "wifi_ssid": _pick(row, "无线名称", "wifi_ssid"),
            "wifi_pwd": _pick(row, "无线密码", "wifi_pwd"),
            "remark": _pick(row, "房间说明", "说明", "remark"),
        }
        if aid:
            p["area_id"] = aid
        if fid:
            p["floor_id"] = fid
        save_room(conn, user, p)
        for col, field in (("水", "water_available"), ("水可用", "water_available"),
                           ("电", "power_available"), ("电可用", "power_available")):
            if col in row and str(row[col]).strip():
                room_field(conn, user, {"room_no": rn, "field": field, "value": _flag(row[col])})
        return True
    if kind == "assets":
        rn = _pick(row, "房间号", "room_no")
        an = _pick(row, "台账项", "物品名称", "asset_name")
        if not rn or not an:
            return False
        items = rows_to_list(conn.execute("SELECT * FROM dorm_room_asset WHERE room_no=? AND asset_name=?", (rn, an)))
        old = items[0] if items else {}
        p = dict(old)
        p.update({
            "room_no": rn, "asset_name": an,
            "asset_category": _pick(row, "分类", "asset_category", default=old.get("asset_category", "其他")),
            "spec": _pick(row, "规格", "spec", default=old.get("spec", "")),
            "qty": _pick(row, "数量", "qty", default=old.get("qty", 1)),
            "unit": _pick(row, "单位", "unit", default=old.get("unit", "台")),
            "is_used": _flag(row.get("是否配置使用", old.get("is_used", 1)), 1),
            "asset_status": _pick(row, "状态", "asset_status", default=old.get("asset_status", "可用")),
            "buy_date": _pick(row, "配置日期", "buy_date", default=old.get("buy_date", "")),
            "remark": _pick(row, "备注", "remark", default=old.get("remark", "")),
        })
        save_asset(conn, user, p)
        return True
    if kind == "persons":
        nm = _pick(row, "姓名", "person_name")
        if not nm:
            return False
        pid = _pick(row, "人员ID", "person_id")
        if pid:
            old = conn.execute("SELECT * FROM dorm_person WHERE person_id=?", (pid,)).fetchone()
            if not old:
                return False
            p = dict(old)
        else:
            p = {}
        p.update({
            "person_id": pid or None, "person_name": nm,
            "gender": _pick(row, "性别", default=p.get("gender", "男")),
            "company": _pick(row, "劳务公司", default=p.get("company", "")),
            "person_tag": _pick(row, "人员编号", default=p.get("person_tag", "")),
            "mobile": _pick(row, "手机号", default=p.get("mobile", "")),
            "id_card": _pick(row, "身份证号", default=p.get("id_card", "")),
            "remark": _pick(row, "备注", default=p.get("remark", "")),
        })
        save_person(conn, user, p)
        return True
    if kind == "stays":
        sid = _pick(row, "记录ID", "stay_id")
        if sid:
            old = conn.execute("SELECT * FROM dorm_stay WHERE stay_id=?", (sid,)).fetchone()
            if not old:
                return False
            p = dict(old)
            if _pick(row, "房间号"): p["room_no"] = _pick(row, "房间号")
            if _pick(row, "床位序号"): p["bed_no"] = _pick(row, "床位序号")
            if _pick(row, "入住日期"): p["check_in_date"] = _pick(row, "入住日期")
            if "退宿日期" in row: p["check_out_date"] = _pick(row, "退宿日期")
            if "备注" in row: p["remark"] = _pick(row, "备注")
            update_stay(conn, user, p)
            return True
        nm = _pick(row, "姓名")
        rn = _pick(row, "房间号")
        if not nm or not rn:
            return False
        gender = _pick(row, "性别", default="男")
        comp = _pick(row, "劳务公司")
        pid = _pick(row, "人员ID")
        if not pid:
            hit = conn.execute("SELECT person_id FROM dorm_person WHERE person_name=? AND gender=? AND company=?", (nm, gender, comp)).fetchone()
            pid = hit["person_id"] if hit else None
        if not pid:
            pid = save_person(conn, user, {
                "person_name": nm, "gender": gender, "company": comp,
                "person_tag": _pick(row, "人员编号"), "mobile": _pick(row, "手机号"),
                "id_card": _pick(row, "身份证号"), "remark": _pick(row, "备注"),
            })["person_id"]
        save_stay(conn, user, {
            "person_id": pid, "room_no": rn, "bed_no": _pick(row, "床位序号", default="1"),
            "check_in_date": _pick(row, "入住日期", default=today()),
            "check_out_date": _pick(row, "退宿日期"), "remark": _pick(row, "备注"),
        })
        return True
    if kind == "electric":
        ym, rn = _pick(row, "账期"), _pick(row, "房间号")
        if not ym or not rn:
            return False
        return save_electric_report(conn, user, {"bill_month": ym, "items": [{
            "room_no": rn, "kwh": _pick(row, "用电量", "本月用电量(kWh)", "kwh", default="0"),
            "remark": _pick(row, "备注")}]})["count"] > 0
    if kind == "water":
        ym, rn = _pick(row, "账期"), _pick(row, "房间号")
        if not ym or not rn:
            return False
        return save_water_report(conn, user, {"bill_month": ym, "items": [{
            "room_no": rn, "m3": _pick(row, "用水量", "用水量(m³)", "m3", default="0"),
            "remark": _pick(row, "备注")}]})["count"] > 0
    if kind == "repairs":
        rid = _pick(row, "维修ID", "repair_id")
        if rid:
            old = conn.execute("SELECT * FROM dorm_repair WHERE repair_id=?", (rid,)).fetchone()
            if not old:
                return False
            st = _pick(row, "状态", default=old["status"])
            if st in ("已完成", "已关闭"):
                close_repair(conn, user, int(rid), {"result": _pick(row, "处理结果", default=old["result"] or "")})
            else:
                conn.execute("UPDATE dorm_repair SET status=?,handler=?,urgency=? WHERE repair_id=?",
                             (st, _pick(row, "处理人", default=old["handler"] or ""),
                              _pick(row, "紧急程度", default=old["urgency"]), rid))
                audit(conn, user, "导入更新维修单", rid, st)
                conn.commit()
            return True
        rn, cat, prob = _pick(row, "房间号"), _pick(row, "大类"), _pick(row, "问题描述")
        if not (rn and cat and prob):
            return False
        save_repair(conn, user, {"room_no": rn, "category": cat, "urgency": _pick(row, "紧急程度", default="一般"),
                                 "utility_status": _pick(row, "水电状态", default="正常"), "problem": prob})
        return True
    if kind == "bills":
        ym, rn, nm = _pick(row, "账期"), _pick(row, "房间号"), _pick(row, "姓名")
        days = _pick(row, "计费天数")
        if not (ym and rn and days):
            return False
        b = conn.execute("SELECT bill_id FROM dorm_utility_bill WHERE bill_month=?", (ym,)).fetchone()
        if not b:
            return False
        sql = "SELECT detail_id FROM dorm_utility_detail WHERE bill_id=? AND room_no=?"
        args = [b["bill_id"], rn]
        if nm:
            sql += " AND person_name=?"
            args.append(nm)
        d = conn.execute(sql, args).fetchone()
        if not d:
            return False
        update_detail_days(conn, user, d["detail_id"], int(float(days)))
        return True
    raise BizError("不支持的导入类型：" + kind)


def import_csv_data(conn, user, kind, text):
    """按数据类型导入 CSV，返回成功条数与逐行错误提示"""
    if kind not in EXPORT_TEMPLATES:
        raise BizError("不支持的导入类型")
    require(user, {"rooms": "space.write", "space": "space.write", "assets": "asset.write",
                   "stays": "stay.write", "persons": "person.write", "electric": "utility.fill",
                   "water": "utility.fill", "repairs": "repair.write", "bills": "utility.audit"}[kind])
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    cnt, errors = 0, []
    for idx, row in enumerate(reader, 2):
        if not any(str(v or "").strip() for v in row.values()):
            continue
        try:
            if _import_one(conn, user, kind, row):
                cnt += 1
        except Exception as e:
            errors.append("第%d行：%s" % (idx, str(e)[:120]))
    audit(conn, user, "CSV 批量导入", kind, "成功=%d 失败=%d" % (cnt, len(errors)))
    conn.commit()
    return {"count": cnt, "errors": errors[:20]}


def _target_rooms(conn, p):
    sql = "SELECT room_no FROM dorm_room WHERE 1=1"
    args = []
    if p.get("area_id"):
        sql += " AND area_id=?"
        args.append(int(p["area_id"]))
    if p.get("floor_id"):
        sql += " AND floor_id=?"
        args.append(int(p["floor_id"]))
    if p.get("room_nos"):
        nos = [str(x).strip() for x in (p["room_nos"] if isinstance(p["room_nos"], list) else str(p["room_nos"]).replace("，", ",").split(",")) if str(x).strip()]
        if nos:
            sql += " AND room_no IN (" + ",".join("?" for _ in nos) + ")"
            args += nos
    elif p.get("room_q"):
        sql += " AND room_no LIKE ?"
        args.append("%" + str(p["room_q"]).strip() + "%")
    return [r["room_no"] for r in conn.execute(sql, args)]


def _apply_value(cur, field, value, mode):
    if mode == "delta":
        return round(float(cur or 0) + float(value or 0), 2)
    if mode == "percent":
        return round(float(cur or 0) * (1 + float(value or 0) / 100.0), 2)
    return value


def batch_update(conn, user, p):
    """按区域/楼层/房间范围批量调整参数；统一权限与字段白名单"""
    kind = p.get("kind")
    field = p.get("field")
    value = p.get("value")
    mode = p.get("mode") or "set"
    perms = {"rooms": "space.write", "space": "space.write", "assets": "asset.write",
             "electric": "utility.fill", "water": "utility.fill", "repairs": "repair.write",
             "bills": "utility.audit", "stays": "stay.write", "persons": "person.write"}
    if kind not in perms or field in (None, ""):
        raise BizError("请选择批量调整的数据类型与字段")
    require(user, perms[kind])
    rooms = _target_rooms(conn, p)
    if not rooms:
        raise BizError("所选范围内没有房间")
    cnt, errors = 0, []
    if kind in ("rooms", "space"):
        allow = ROOM_INLINE_FIELDS + ("water_available", "power_available")
        if field not in allow:
            raise BizError("字段 %s 不支持批量调整" % field)
        for rn in rooms:
            try:
                if field in ("water_available", "power_available"):
                    v = _flag(value)
                    conn.execute("UPDATE dorm_room SET %s=? WHERE room_no=?" % field, (v, rn))
                    sync_utility_assets(conn, rn)
                    audit(conn, user, "批量调整房间", rn, "%s=%s" % (field, v))
                elif field == "bed_total" and mode != "set":
                    old = conn.execute("SELECT bed_total FROM dorm_room WHERE room_no=?", (rn,)).fetchone()["bed_total"]
                    room_field(conn, user, {"room_no": rn, "field": field, "value": int(_apply_value(old, field, value, mode))})
                else:
                    room_field(conn, user, {"room_no": rn, "field": field, "value": value})
                cnt += 1
            except Exception as e:
                errors.append("%s：%s" % (rn, str(e)[:100]))
    elif kind == "assets":
        if field not in ("is_used", "asset_status", "qty", "spec", "unit", "asset_category", "remark"):
            raise BizError("台账字段 %s 不支持批量调整" % field)
        sql = "SELECT * FROM dorm_room_asset WHERE room_no IN (" + ",".join("?" for _ in rooms) + ")"
        args = list(rooms)
        if p.get("asset_name"):
            sql += " AND asset_name=?"
            args.append(p["asset_name"])
        if p.get("asset_category"):
            sql += " AND asset_category=?"
            args.append(p["asset_category"])
        for a in conn.execute(sql, args).fetchall():
            try:
                v = _flag(value) if field == "is_used" else (_apply_value(a[field], field, value, mode) if field == "qty" and mode != "set" else value)
                conn.execute("UPDATE dorm_room_asset SET %s=?,update_by=?,update_time=? WHERE asset_id=?" % field,
                             (v, user["username"], now(), a["asset_id"]))
                cnt += 1
            except Exception as e:
                errors.append("%s/%s：%s" % (a["room_no"], a["asset_name"], str(e)[:100]))
        sync_utility_assets(conn)
    elif kind in ("electric", "water"):
        ym = str(p.get("bill_month") or "").strip()
        month_bounds(ym)
        tbl = "dorm_water_report" if kind == "water" else "dorm_electric_report"
        col = "m3" if kind == "water" else "kwh"
        if field not in (col, "remark"):
            raise BizError("填报字段 %s 不支持批量调整" % field)
        items = []
        skipped = 0
        for rn in rooms:
            old = conn.execute("SELECT * FROM %s WHERE bill_month=? AND room_no=?" % tbl, (ym, rn)).fetchone()
            if old and old["status"] == "已通过":
                skipped += 1
                errors.append("%s：已审核通过，已跳过" % rn)
                continue
            if field == "remark":
                items.append({"room_no": rn, col: old[col] if old else 0, "remark": value})
            else:
                nv = _apply_value(old[col] if old else 0, col, value, mode)
                items.append({"room_no": rn, col: nv, "remark": old["remark"] if old else ""})
            cnt += 1
        if items:
            fn = save_water_report if kind == "water" else save_electric_report
            fn(conn, user, {"bill_month": ym, "items": items})
            cnt = len(items)
        elif skipped:
            raise BizError("所选填报记录均已审核通过，不可批量调整")
    elif kind == "repairs":
        if field not in ("status", "handler", "urgency", "limit_hours"):
            raise BizError("维修字段 %s 不支持批量调整" % field)
        sql = "SELECT * FROM dorm_repair WHERE room_no IN (" + ",".join("?" for _ in rooms) + ") AND status IN ('待处理','处理中')"
        for r in conn.execute(sql, rooms).fetchall():
            try:
                if field == "status" and value in ("已完成", "已关闭"):
                    close_repair(conn, user, r["repair_id"], {"result": p.get("result") or "批量处理完成"})
                else:
                    conn.execute("UPDATE dorm_repair SET %s=? WHERE repair_id=?" % field, (value, r["repair_id"]))
                    audit(conn, user, "批量调整维修单", r["repair_id"], "%s=%s" % (field, value))
                    conn.commit()
                cnt += 1
            except Exception as e:
                errors.append("%s：%s" % (r["room_no"], str(e)[:100]))
    elif kind in ("stays", "persons"):
        if field not in ("company", "remark", "person_tag"):
            raise BizError("字段 %s 不支持批量调整" % field)
        if kind == "stays":
            sql = ("SELECT stay_id FROM dorm_stay WHERE (check_out_date IS NULL OR check_out_date='')"
                   " AND room_no IN (" + ",".join("?" for _ in rooms) + ")")
            ids = [r["stay_id"] for r in conn.execute(sql, rooms)]
            for sid in ids:
                conn.execute("UPDATE dorm_stay SET %s=? WHERE stay_id=?" % field, (value, sid))
                if field == "company":
                    conn.execute("UPDATE dorm_person SET company=? WHERE person_id=(SELECT person_id FROM dorm_stay WHERE stay_id=?)", (value, sid))
            cnt = len(ids)
        else:
            sql = ("SELECT DISTINCT person_id FROM dorm_stay WHERE room_no IN (" +
                   ",".join("?" for _ in rooms) + ")")
            ids = [r["person_id"] for r in conn.execute(sql, rooms)]
            for pid in ids:
                conn.execute("UPDATE dorm_person SET %s=? WHERE person_id=?" % field, (value, pid))
            cnt = len(ids)
    elif kind == "bills":
        if field != "bill_days":
            raise BizError("账单明细仅支持批量调整计费天数")
        ym = str(p.get("bill_month") or "").strip()
        b = conn.execute("SELECT * FROM dorm_utility_bill WHERE bill_month=?", (ym,)).fetchone()
        if not b:
            raise BizError("请先选择账期")
        if b["bill_status"] != "草稿":
            raise BizError("账单已确认，请先撤销确认")
        for d in conn.execute("SELECT * FROM dorm_utility_detail WHERE bill_id=? AND room_no IN (" +
                              ",".join("?" for _ in rooms) + ")", [b["bill_id"]] + rooms).fetchall():
            try:
                nd = int(_apply_value(d["bill_days"], field, value, mode))
                update_detail_days(conn, user, d["detail_id"], nd)
                cnt += 1
            except Exception as e:
                errors.append("%s：%s" % (d["room_no"], str(e)[:100]))
    audit(conn, user, "批量调整", "%s.%s" % (kind, field), "范围房间=%d 成功=%d 失败=%d" % (len(rooms), cnt, len(errors)))
    conn.commit()
    return {"count": cnt, "rooms": len(rooms), "errors": errors[:20]}


def read_xlsx_first_sheet(path):
    """仅用标准库读取 .xlsx 首个工作表为二维列表（支持导入原 59 列横铺 Excel 主表）"""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
          "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", ns):
                shared.append("".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")))
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}
        sh = wb.find("m:sheets/m:sheet", ns)
        rid = sh.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]
        target = rel_map[rid]
        if not target.startswith("xl/"):
            target = "xl/" + target.lstrip("/")
        sheet = ET.fromstring(z.read(target))
        out = []
        for row in sheet.findall("m:sheetData/m:row", ns):
            cells = {}
            for c in row.findall("m:c", ns):
                ref = c.attrib.get("r", "")
                col = re.match(r"([A-Z]+)", ref)
                if not col:
                    continue
                idx = 0
                for ch in col.group(1):
                    idx = idx * 26 + (ord(ch) - 64)
                t = c.attrib.get("t")
                v = c.find("m:v", ns)
                is_el = c.find("m:is", ns)
                if t == "s" and v is not None:
                    val = shared[int(v.text)]
                elif t == "inlineStr" and is_el is not None:
                    val = "".join(x.text or "" for x in is_el.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"))
                elif v is not None:
                    val = v.text or ""
                else:
                    val = ""
                cells[idx - 1] = val
            if cells:
                width = max(cells) + 1
                out.append([cells.get(i, "") for i in range(width)])
        return out


def import_legacy_xlsx(conn, user, path):
    """解析原《26年宿舍人员情况.xlsx》横铺 59 列主表：每房首行取房号/床位/性别/WiFi，12 组区块转独立入住记录"""
    require(user, "import.data")
    grid = read_xlsx_first_sheet(path)
    rooms_created = 0
    stays_created = 0
    warnings = []
    for line_no, row in enumerate(grid, 1):
        room_raw = str(row[0] if len(row) > 0 else "").strip()
        m = re.match(r"^(\d{1,3})", room_raw)
        if not m:
            continue
        room_no = m.group(1)
        bed_total = int(float(re.sub(r"[^\d.]", "", str(row[1]))) or 4) if len(row) > 1 and re.search(r"\d", str(row[1])) else 4
        bed_total = max(1, min(20, bed_total))
        gender = "不限"
        if "男" in room_raw or "女" in room_raw:
            gender = "男" if ("男" in room_raw and "女" not in room_raw) else ("女" if "女" in room_raw else "不限")
        wifi = re.search(r"(?:无线|WiFi)[:：]\s*([^\s;；]+)", room_raw)
        pwd = re.search(r"(?:密码)[:：]\s*([^\s;；]+)", room_raw)
        status = "锁房" if "锁" in room_raw else "正常"
        if not conn.execute("SELECT 1 FROM dorm_room WHERE room_no=?", (room_no,)).fetchone():
            save_room(conn, user, {"room_no": room_no, "bed_total": bed_total, "room_type": "大间" if "大间" in room_raw else ("小间" if "小间" in room_raw else "标准间"),
                                   "gender_limit": gender, "room_status": status, "wifi_ssid": wifi.group(1) if wifi else "",
                                   "wifi_pwd": pwd.group(1) if pwd else "", "remark": "原表迁移"})
            rooms_created += 1
        # 区块 1：F/G/I/J/K = 5/6/8/9/10；后续每 4 列一组：L..(11+4k)
        blocks = [(5, 6, 8, 9, 10, True)]
        for start in range(11, min(len(row), 60), 4):
            blocks.append((start, None, start + 2, start + 3, None, False))
        for start, bed_idx, name_idx, in_idx, rem_idx, has_rem in blocks:
            if name_idx >= len(row):
                continue
            raw_name = str(row[name_idx] or "").strip()
            if not raw_name:
                continue
            nm = re.split(r"[（(]", raw_name)[0].strip()
            remark = str(row[rem_idx] or "").strip() if rem_idx is not None and rem_idx < len(row) else ""
            if re.search(r"[（(].*[）)]", raw_name):
                remark = (remark + " " + raw_name[raw_name.find("(") if "(" in raw_name else raw_name.find("（"):]).strip()
            comp = str(row[start] or "").strip() if start < len(row) else ""
            bed_no = 1
            if bed_idx is not None and bed_idx < len(row):
                bm = re.search(r"\d+", str(row[bed_idx]))
                if bm:
                    bed_no = int(bm.group(0))
            ci_raw = str(row[in_idx] or "").strip() if in_idx < len(row) else ""
            co_raw = str(row[start + 3] or "").strip() if (not has_rem and start + 3 < len(row)) else ""
            ci = normalize_legacy_date(ci_raw)
            co = normalize_legacy_date(co_raw)
            if ci_raw and not ci:
                warnings.append("第 %d 行入住日期「%s」无法自动识别，需人工确认" % (line_no, ci_raw))
                continue
            if co_raw and not co:
                warnings.append("第 %d 行退宿日期「%s」无法自动识别，需人工确认" % (line_no, co_raw))
                co = None
            if not ci:
                continue
            if bed_no > bed_total:
                bed_no = 1
            p = conn.execute("SELECT person_id,company,gender FROM dorm_person WHERE person_name=?", (nm,)).fetchone()
            g = "男" if gender == "男" else ("女" if gender == "女" else "男")
            if p:
                pid = p["person_id"]
            else:
                pid = save_person(conn, user, {"person_name": nm, "gender": g, "company": comp or "未分类", "remark": "原表迁移"})["person_id"]
            # 避免重复导入同一人同一天
            dup = conn.execute("SELECT 1 FROM dorm_stay WHERE person_id=? AND check_in_date=? AND room_no=?", (pid, ci, room_no)).fetchone()
            if dup:
                continue
            conn.execute(
                """INSERT INTO dorm_stay(person_id,person_name,company,room_no,bed_no,check_in_date,check_out_date,stay_status,stay_type,remark,create_by,create_time)
                   VALUES(?,?,?,?,?,?,?,?, '新入住',?,?,?)""",
                (pid, nm, comp or "未分类", room_no, bed_no, ci, co, "已退宿" if co else "在住", remark, user["username"], now()),
            )
            stays_created += 1
    recalc_beds(conn)
    audit(conn, user, "导入原 Excel 主表", path, "房间=%d 入住=%d 警告=%d" % (rooms_created, stays_created, len(warnings)))
    conn.commit()
    return {"rooms": rooms_created, "stays": stays_created, "warnings": warnings[:30]}


def normalize_legacy_date(s):
    s = str(s or "").strip()
    if not s:
        return None
    # 纯天数（水电表/备注误填）
    if re.match(r"^\d{1,2}$", s):
        return None
    s = s.replace("/", ".").replace("-", ".")
    m = re.match(r"^(\d{2}|\d{4})\.(\d{1,2})\.(\d{1,2})$", s)
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 100:
        y += 2000
    try:
        return date(y, mo, d).isoformat()
    except ValueError:
        return None


# ---------------- 记录维护：编辑与删除 ----------------

def update_stay(conn, user, p):
    """编辑入住记录（含关联人员档案的身份证等字段），保存后自动重算床位"""
    require(user, "stay.write")
    sid = p.get("stay_id")
    s = conn.execute("SELECT * FROM dorm_stay WHERE stay_id=?", (sid,)).fetchone()
    if not s:
        raise BizError("入住记录不存在")
    person = conn.execute("SELECT * FROM dorm_person WHERE person_id=?", (s["person_id"],)).fetchone()
    if not person:
        raise BizError("关联人员档案不存在")

    # 人员档案字段（身份证改查）
    id_card = str(p.get("id_card") or "").strip().upper()
    if id_card != (person["id_card"] or ""):
        if id_card:
            if not re.match(r"^\d{17}[\dX]$", id_card):
                raise BizError("身份证号须为 18 位")
            dup = conn.execute("SELECT person_id FROM dorm_person WHERE id_card=?", (id_card,)).fetchone()
            if dup and dup["person_id"] != person["person_id"]:
                raise BizError("该身份证已建档，不能重复")
        conn.execute("UPDATE dorm_person SET id_card=? WHERE person_id=?", (id_card or None, person["person_id"]))
    name = str(p.get("person_name") or "").strip()
    if not (2 <= len(name) <= 20):
        raise BizError("姓名须为 2–20 字")
    mobile = str(p.get("mobile") or "").strip()
    if mobile and not re.match(r"^1\d{10}$", mobile):
        raise BizError("手机号须为 11 位且以 1 开头")
    company = str(p.get("company") or "").strip()
    conn.execute("UPDATE dorm_person SET person_name=?,gender=?,company=?,mobile=? WHERE person_id=?",
                 (name, p.get("gender") or person["gender"], company, mobile, person["person_id"]))
    if name != person["person_name"]:
        conn.execute("UPDATE dorm_stay SET person_name=? WHERE person_id=?", (name, person["person_id"]))

    # 入住日期与退宿日期
    ci = parse_date(p.get("check_in_date") or s["check_in_date"], "入住日期")
    co = parse_date(p.get("check_out_date"), "退宿日期")
    if ci > today():
        raise BizError("入住日期不能选择未来时间")
    if co and co < ci:
        raise BizError("退宿日期不能早于入住日期")
    if co and co > today():
        raise BizError("退宿日期不能选择未来时间")

    # 房间/床位调整（校验上限与冲突，排除自身记录）
    new_room = str(p.get("room_no") or s["room_no"]).strip()
    new_bed = int(p.get("bed_no") or s["bed_no"])
    if new_room != s["room_no"] or new_bed != s["bed_no"]:
        r = conn.execute("SELECT * FROM dorm_room WHERE room_no=?", (new_room,)).fetchone()
        if not r:
            raise BizError("房间不存在")
        if r["room_status"] != "正常":
            raise BizError("房间当前状态为「%s」，禁止调整入住" % r["room_status"])
        if not conn.execute("SELECT 1 FROM dorm_bed WHERE room_no=? AND bed_no=?", (new_room, new_bed)).fetchone():
            raise BizError("床位不存在")
        if r["gender_limit"] in ("男", "女") and (p.get("gender") or person["gender"]) != r["gender_limit"]:
            raise BizError("该房间为%s寝，不能登记该人员" % r["gender_limit"])
        occ = conn.execute(
            "SELECT COUNT(*) FROM dorm_stay WHERE room_no=? AND bed_no=? AND stay_id<>? AND (check_out_date IS NULL OR check_out_date='')",
            (new_room, new_bed, sid)).fetchone()[0]
        if occ:
            raise BizError("目标床位当前有人，请选择其他床位")

    conn.execute(
        "UPDATE dorm_stay SET room_no=?,bed_no=?,check_in_date=?,check_out_date=?,company=?,stay_status=?,remark=? WHERE stay_id=?",
        (new_room, new_bed, ci, co, company, "已退宿" if co else "在住",
         p.get("remark") or "", sid))
    recalc_beds(conn)
    audit(conn, user, "编辑入住记录", "%s-%s" % (new_room, new_bed),
          "%s / 身份证%s / %s" % (name, "已更新" if id_card != (person["id_card"] or "") else "未变", ci))
    conn.commit()
    return {"stay_id": sid}


def delete_record(conn, user, p):
    """按白名单删除业务记录，自动处理床位与房间状态联动"""
    kind, rid = p.get("kind"), p.get("id")
    perms = {"person": "person.write", "stay": "stay.write", "repair": "repair.write",
             "electric_report": "utility.fill", "water_report": "utility.fill", "transfer": "stay.write"}
    if kind not in perms:
        raise BizError("不支持的记录类型")
    require(user, perms[kind])
    if rid is None or rid == "":
        raise BizError("缺少记录编号")
    if kind == "person":
        if conn.execute("SELECT COUNT(*) FROM dorm_stay WHERE person_id=?", (rid,)).fetchone()[0]:
            raise BizError("该人员存在入住记录，不可删除；如需移除请先处理入住记录")
        conn.execute("DELETE FROM dorm_person WHERE person_id=?", (rid,))
    elif kind == "stay":
        conn.execute("DELETE FROM dorm_stay WHERE stay_id=?", (rid,))
        recalc_beds(conn)
    elif kind == "repair":
        conn.execute("DELETE FROM dorm_repair WHERE repair_id=?", (rid,))
        refresh_repair_effects(conn)
        recalc_beds(conn)
    elif kind in ("electric_report", "water_report"):
        tbl = "dorm_electric_report" if kind == "electric_report" else "dorm_water_report"
        r = conn.execute("SELECT status FROM %s WHERE report_id=?" % tbl, (rid,)).fetchone()
        if not r:
            raise BizError("填报记录不存在")
        if r["status"] == "已通过":
            require(user, "utility.audit")
        conn.execute("DELETE FROM %s WHERE report_id=?" % tbl, (rid,))
    elif kind == "transfer":
        conn.execute("DELETE FROM dorm_transfer WHERE transfer_id=?", (rid,))
    audit(conn, user, "删除记录", str(kind), str(rid))
    conn.commit()
    return {"ok": True}
