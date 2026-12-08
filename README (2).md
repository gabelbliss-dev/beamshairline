# Beams Hairline – dynamic website

Your original design, now with customer accounts, a cart and ordering, and an admin dashboard.
Local development uses Node.js; Vercel deployments use PostgreSQL for persistent accounts, products and orders.

## 1. Run it on your computer

1. Install **Node.js 18 or newer** from https://nodejs.org (choose the LTS version).
2. Copy your image files into `public/images/` (the same `images` folder your old site used, including `beams logo.png`, `lady hair.png`, `1.jpeg` and so on). Also put `favicon.png` into `public/`.
3. Copy `.env.example` to a new file named `.env`, then set your own admin email and a long, private admin password.
4. Open a terminal in this folder and run:

   ```
   node server.js
   ```

5. Visit http://localhost:3000 for the store and http://localhost:3000/admin.html for the dashboard.

The admin account is created automatically the first time the server starts, using the email and password from `.env`.
If you leave `ADMIN_PASSWORD` empty, a random password is printed in the terminal once. Write it down.

## 2. What you can do

**Customers**
- Create an account and log in.
- Add wigs to a cart, check out with delivery details, and see their orders and status under "My orders".
- Cancel an order while it is still pending.

**You (admin dashboard at `/admin.html`)**
- **Overview:** pending orders, money received, orders this week, customers.
- **Orders:** search and filter, open an order to see items, address and notes, change its status
  (Pending → Confirmed → Paid → Shipped → Delivered, or Cancelled), and message the customer on WhatsApp in one tap.
  A "New order received" alert appears while the dashboard is open.
- **Products:** add, edit, hide or delete products, upload photos from your phone, mark items sold out, set badges like "Hot Seller".
- **Customers:** everyone who signed up, with their order count and total paid.

Prices on the site are "From" prices, so the cart shows an *estimated* total. Customers are told you will confirm the final price
(length, colour, delivery) before they pay. Mark an order **Paid** only after the money arrives.

## 3. Deploying to Vercel

The repository includes a Vercel Function for the API, serves the storefront from `public/`, and uses PostgreSQL when one of these environment variables is available: `POSTGRES_URL`, `DATABASE_URL`, or `POSTGRES_PRISMA_URL`.

Connect a PostgreSQL database in the Vercel project settings and make sure its connection string is available to Production and Preview deployments. Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` in Vercel's Environment Variables before deploying. The database table and starter products are created automatically on the first API request.

Product image uploads from the admin page use the connected public Vercel Blob store. Vercel provides `BLOB_READ_WRITE_TOKEN` when the store is connected to the project.

## 4. Other hosting

Because the site now has a server, it needs hosting that runs Node.js. Plain "upload HTML files" hosting will not work.

- **Easy options:** Render, Railway, Fly.io or any VPS. Set the start command to `node server.js`.
- **cPanel hosting:** many plans have "Setup Node.js App". Use `server.js` as the startup file.
- Set the same values from `.env` in your host's "Environment variables" screen, and add `TRUST_PROXY=1`.
- Use a host with **persistent disk** (or a VPS). Your data lives in `data/db.json` and uploaded photos in `public/uploads/`.
  Hosts with a temporary disk will erase them on every restart.
- Always use **HTTPS** (every host above provides it free). Login cookies are marked secure automatically when HTTPS is used.

## 5. Backups

For local development, back up `data/db.json` and `public/uploads/` regularly. On Vercel, back up the connected PostgreSQL database and Vercel Blob store.

## 6. Folder guide

```
server.js            the server (login, products, orders, admin)
.env                 your private settings (never share or upload this)
data/db.json         created automatically: your store data
public/
  index.html         the store page
  style.css          your original styles + new cart/login/responsive styles
  admin.html/.css    the admin dashboard
  js/common.js       shared helpers
  js/app.js          store: products, cart, login, orders
  js/admin.js        dashboard
  images/            your product and logo images
  uploads/           photos uploaded from the dashboard
```

## 7. Not included yet (good next steps)

- **Online card payment** (for example Paystack or Flutterwave). Right now payment is agreed with the customer after they order.
- **"Forgot password" emails.** For now, a customer who forgets their password needs a new account (or you can ask a developer to add email reset).
- **Email or SMS order alerts.** The dashboard shows new orders while it is open, but does not email you.
- For a very busy shop (many orders every day), consider moving the PostgreSQL JSON state into normalized tables.

## 8. Security notes

- Passwords are stored hashed (scrypt), never in plain text.
- Login sessions use HttpOnly cookies, repeated wrong passwords are blocked for a while, and cross-site requests are refused.
- Prices are always calculated on the server, so customers cannot change what they pay by editing the page.
- Uploaded files are checked to be real images before they are saved.
- Keep `.env` private and choose a strong admin password.
