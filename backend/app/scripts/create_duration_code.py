import argparse
import secrets
import string

from app.core.database import Base, SessionLocal, engine
from app.models.duration_code import DurationCode


def make_code(length: int = 16) -> str:
    alphabet = string.ascii_uppercase + string.digits
    raw = "".join(secrets.choice(alphabet) for _ in range(length))
    return "-".join(raw[index:index + 4] for index in range(0, len(raw), 4))


def main() -> None:
    parser = argparse.ArgumentParser(description="创建软件使用时长码")
    parser.add_argument("--code", default=None, help="指定时长码，不传则自动生成")
    parser.add_argument("--minutes", type=int, required=True, help="增加的软件使用分钟数")
    args = parser.parse_args()

    if args.minutes <= 0:
        raise SystemExit("--minutes 必须大于 0")

    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        code = (args.code or make_code()).strip().upper()
        duration_code = DurationCode(code=code, seconds=args.minutes * 60)
        db.add(duration_code)
        db.commit()
        print(f"created duration code: {code} ({args.minutes} minutes)")
    finally:
        db.close()


if __name__ == "__main__":
    main()

