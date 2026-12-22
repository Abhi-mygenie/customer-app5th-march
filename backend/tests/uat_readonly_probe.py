# Read-only UAT DB probe: lists collection counts and a sample restaurant_id (no writes, no secrets printed)
import asyncio, os
from pathlib import Path
from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient

load_dotenv(Path(__file__).parent.parent / ".env")


async def main():
    c = AsyncIOMotorClient(os.environ["MONGO_URL"], serverSelectionTimeoutMS=5000)
    db = c[os.environ["DB_NAME"]]
    names = await db.list_collection_names()
    print("collections:", len(names))
    for coll in ["customer_app_config", "dietary_tags_mapping", "status_checks", "users", "customers"]:
        if coll in names:
            print(coll, await db[coll].estimated_document_count())
    docs = await db.customer_app_config.find({}, {"_id": 0, "restaurant_id": 1}).to_list(3)
    print("sample config restaurant_ids:", [d.get("restaurant_id") for d in docs])
    d2 = await db.dietary_tags_mapping.find({}, {"_id": 0, "restaurant_id": 1}).to_list(2)
    print("sample dietary restaurant_ids:", [d.get("restaurant_id") for d in d2])

asyncio.run(main())
