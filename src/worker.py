import json
import secrets
import hashlib
import hmac
import uuid

from workers import WorkerEntrypoint, Response


def reply(data, status=200):
    return Response.json(data, {
        "status": status,
        "headers": {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin"
        }
    })


def password_hash(password):
    salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), bytes.fromhex(salt), 210000
    )
    return salt + "$" + key.hex()


def check_password(password, stored):
    try:
        salt, expected = stored.split("$", 1)
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt), 210000
        ).hex()
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def make_id():
    return str(uuid.uuid4())


class Default(WorkerEntrypoint):

    async def fetch(self, request):

        try:
            path = str(request.url).split("?")[0].rstrip("/")
            method = request.method.upper()
            db = self.env.DB

            if path == "/api/health":
                return reply({
                    "status": "online",
                    "platform": "STARCOIN",
                    "mode": "DEMO",
                    "database": "connected"
                })

            # Registration
            if path == "/api/register" and method == "POST":
                data = await request.json()

                email = str(data.get("email", "")).strip().lower()
                password = str(data.get("password", ""))

                if "@" not in email or len(email) > 254:
                    return reply({"error": "Invalid email"}, 400)

                if len(password) < 12 or len(password) > 128:
                    return reply({
                        "error": "Password must be 12-128 characters"
                    }, 400)

                user_id = make_id()

                await db.prepare(
                    "INSERT INTO users(id,email,password_hash) VALUES(?,?,?)"
                ).bind(
                    user_id, email, password_hash(password)
                ).run()

                for asset, amount in [
                    ("USD", 10000),
                    ("BTC", 1),
                    ("ETH", 10),
                    ("STAR", 100000)
                ]:
                    await db.prepare(
                        "INSERT INTO balances(user_id,asset,available) VALUES(?,?,?)"
                    ).bind(user_id, asset, amount).run()

                token = secrets.token_urlsafe(32)
                token_hash = hashlib.sha256(token.encode()).hexdigest()

                await db.prepare(
                    """INSERT INTO sessions(token_hash,user_id,expires_at)
                    VALUES(?,?,datetime('now','+1 day'))"""
                ).bind(token_hash, user_id).run()

                return reply({
                    "token": token,
                    "user": {"id": user_id, "email": email},
                    "message": "Demo account created"
                }, 201)

            # Login
            if path == "/api/login" and method == "POST":
                data = await request.json()
                email = str(data.get("email", "")).strip().lower()
                password = str(data.get("password", ""))

                user = await db.prepare(
                    "SELECT id,email,password_hash FROM users WHERE email=?"
                ).bind(email).first()

                if not user or not check_password(
                    password, user.password_hash
                ):
                    return reply({"error": "Invalid credentials"}, 401)

                token = secrets.token_urlsafe(32)
                token_hash = hashlib.sha256(token.encode()).hexdigest()

                await db.prepare(
                    """INSERT INTO sessions(token_hash,user_id,expires_at)
                    VALUES(?,?,datetime('now','+1 day'))"""
                ).bind(token_hash, user.id).run()

                return reply({
                    "token": token,
                    "user": {"id": user.id, "email": user.email}
                })

            # Public markets
            if path == "/api/markets":
                return reply({
                    "markets": [
                        {"symbol": "BTC/USD", "price": 65000, "change": 2.4},
                        {"symbol": "ETH/USD", "price": 3200, "change": 1.7},
                        {"symbol": "STAR/USD", "price": 0.10, "change": 5.2}
                    ],
                    "data_type": "illustrative_demo_prices"
                })

            # Authenticate private endpoints
            user_id = None
            auth = request.headers.get("Authorization") or ""

            if auth.startswith("Bearer "):
                token_hash = hashlib.sha256(
                    auth[7:].encode()
                ).hexdigest()

                session = await db.prepare(
                    """SELECT user_id FROM sessions
                    WHERE token_hash=?
                    AND expires_at > datetime('now')"""
                ).bind(token_hash).first()

                if session:
                    user_id = session.user_id

            if path.startswith("/api/private/") and not user_id:
                return reply({"error": "Authentication required"}, 401)

            # Balances
            if path == "/api/private/balances":
                rows = await db.prepare(
                    """SELECT asset,available FROM balances
                    WHERE user_id=? ORDER BY asset"""
                ).bind(user_id).all()

                return reply({
                    "balances": [
                        {"asset": row.asset, "available": row.available}
                        for row in rows.results
                    ]
                })

            # Submit demo order
            if path == "/api/private/orders" and method == "POST":
                data = await request.json()

                market = str(data.get("market", "")).upper()
                side = str(data.get("side", "")).lower()
                order_type = str(data.get("type", "limit")).lower()

                try:
                    quantity = float(data.get("quantity", 0))
                    price = (
                        float(data.get("price", 0))
                        if order_type == "limit" else None
                    )
                except (TypeError, ValueError):
                    return reply({"error": "Invalid numeric values"}, 400)

                if market not in ("BTC/USD", "ETH/USD", "STAR/USD"):
                    return reply({"error": "Unsupported market"}, 400)

                if side not in ("buy", "sell"):
                    return reply({"error": "Invalid side"}, 400)

                if order_type not in ("limit", "market"):
                    return reply({"error": "Invalid order type"}, 400)

                if not 0 < quantity <= 1000000:
                    return reply({"error": "Invalid quantity"}, 400)

                if order_type == "limit" and not 0 < price <= 100000000:
                    return reply({"error": "Invalid price"}, 400)

                order_id = make_id()

                await db.prepare(
                    """INSERT INTO orders
                    (id,user_id,market,side,order_type,price,quantity)
                    VALUES(?,?,?,?,?,?,?)"""
                ).bind(
                    order_id, user_id, market, side,
                    order_type, price, quantity
                ).run()

                return reply({
                    "order_id": order_id,
                    "status": "open",
                    "message": "Demo order queued; no execution or settlement"
                }, 201)

            # Order history
            if path == "/api/private/orders":
                rows = await db.prepare(
                    """SELECT id,market,side,order_type,price,
                    quantity,status,created_at
                    FROM orders WHERE user_id=?
                    ORDER BY created_at DESC LIMIT 100"""
                ).bind(user_id).all()

                return reply({
                    "orders": [
                        {
                            "id": r.id,
                            "market": r.market,
                            "side": r.side,
                            "type": r.order_type,
                            "price": r.price,
                            "quantity": r.quantity,
                            "status": r.status
                        }
                        for r in rows.results
                    ]
                })

            if path.startswith("/api/"):
                return reply({"error": "API route not found"}, 404)

            return await self.env.ASSETS.fetch(request)

        except Exception:
            return reply({"error": "Internal server error"}, 500)
