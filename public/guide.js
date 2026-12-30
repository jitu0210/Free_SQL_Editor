window.SQL_GUIDE = [
  {
    id: 'what-is-sql',
    title: 'What is SQL?',
    group: 'Fundamentals',
    intro: 'SQL (Structured Query Language) is the standard language for storing, organizing, querying, and modifying data in a relational database management system (RDBMS).',
    blocks: [
      { type: 'p', text: 'SQL was developed at IBM in the 1970s and standardized by ANSI/ISO. It is declarative: you describe what result you want, and the database engine decides how to fetch or change it. Popular RDBMS engines include SQLite, MySQL/MariaDB, PostgreSQL, SQL Server, and Oracle.' },
      { type: 'list', items: [
        'Data is organized into tables made of rows (records) and columns (fields).',
        'Tables can be linked with keys to model relationships between entities.',
        'SQL covers defining structure (DDL), working with data (DML/DQL), controlling access (DCL), and managing transactions (TCL).',
        'SQL statements are case-insensitive for keywords, but identifiers may be case-sensitive depending on the engine.'
      ]},
      { type: 'table', headers: ['Term', 'Meaning'], rows: [
        ['Database', 'A collection of related tables, indexes, views, and other objects.'],
        ['Schema', 'A namespace / blueprint describing tables and their structure.'],
        ['Table', 'A two-dimensional structure of rows and columns.'],
        ['Row / Record', 'One entry in a table.'],
        ['Column / Field', 'One attribute of a table with a declared data type.'],
        ['Primary Key', 'A column (or set of columns) that uniquely identifies each row; cannot be NULL.'],
        ['Foreign Key', 'A column referencing the primary key of another table to enforce relationships.'],
        ['Index', 'A lookup structure that speeds up searches and joins on specified columns.'],
        ['View', 'A saved SELECT query that behaves like a virtual table.'],
        ['NULL', 'The absence of a value. NULL is not equal to NULL; use IS NULL / IS NOT NULL.']
      ]},
      { type: 'code', title: 'Relational model example', sql: "CREATE TABLE customers (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  email TEXT UNIQUE\n);\n\nCREATE TABLE orders (\n  id INTEGER PRIMARY KEY,\n  customer_id INTEGER NOT NULL,\n  total REAL NOT NULL,\n  created_at TEXT DEFAULT CURRENT_TIMESTAMP,\n  FOREIGN KEY (customer_id) REFERENCES customers(id)\n);" },
      { type: 'note', text: 'This editor runs SQLite standalone in the browser by default — no server, install, or internet needed. A local Node.js server connection is available as an optional mode.' }
    ]
  },
  {
    id: 'command-categories',
    title: 'SQL Command Categories',
    group: 'Fundamentals',
    intro: 'SQL statements are grouped into five main categories based on what they do.',
    blocks: [
      { type: 'table', headers: ['Category', 'Full name', 'Commands', 'Purpose'], rows: [
        ['DDL', 'Data Definition Language', 'CREATE, ALTER, DROP, TRUNCATE, RENAME', 'Define or change database structure (tables, indexes, views, schemas).'],
        ['DML', 'Data Manipulation Language', 'INSERT, UPDATE, DELETE, UPSERT / REPLACE', 'Add, modify, or remove rows of data.'],
        ['DQL', 'Data Query Language', 'SELECT', 'Retrieve data from one or more tables.'],
        ['DCL', 'Data Control Language', 'GRANT, REVOKE, CREATE USER, DROP USER', 'Control who can access or modify data.'],
        ['TCL', 'Transaction Control Language', 'BEGIN, COMMIT, ROLLBACK, SAVEPOINT', 'Manage atomic groups of changes.']
      ]},
      { type: 'table', headers: ['Command', 'Example'], rows: [
        ['CREATE', 'CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT);'],
        ['ALTER', 'ALTER TABLE products ADD COLUMN price REAL;'],
        ['DROP', 'DROP TABLE products;'],
        ['TRUNCATE', 'TRUNCATE TABLE products;'],
        ['INSERT', "INSERT INTO products (name, price) VALUES ('Pen', 1.50);"],
        ['SELECT', 'SELECT * FROM products;'],
        ['UPDATE', "UPDATE products SET price = 2.00 WHERE name = 'Pen';"],
        ['DELETE', "DELETE FROM products WHERE name = 'Pen';"],
        ['GRANT', 'GRANT SELECT, INSERT ON products TO analyst;'],
        ['REVOKE', 'REVOKE DELETE ON products FROM analyst;'],
        ['COMMIT', 'COMMIT;'],
        ['ROLLBACK', 'ROLLBACK;']
      ]},
      { type: 'note', text: 'DDL statements usually commit implicitly in many databases (SQLite is an exception). Always review WHERE clauses on UPDATE and DELETE before running them.' }
    ]
  },
  {
    id: 'data-types',
    title: 'Data Types',
    group: 'Fundamentals',
    intro: 'Each column has a data type that determines what values it can store and how they are compared.',
    blocks: [
      { type: 'table', headers: ['Category', 'Common types', 'Notes'], rows: [
        ['Integer', 'INTEGER, INT, BIGINT, SMALLINT, TINYINT', 'Whole numbers; INTEGER PRIMARY KEY is the rowid alias in SQLite.'],
        ['Decimal / Float', 'REAL, FLOAT, DOUBLE, DECIMAL(p,s), NUMERIC', 'Approximate (REAL) vs exact (DECIMAL) fractional numbers.'],
        ['Character', 'TEXT, VARCHAR(n), CHAR(n), CLOB', 'Strings; SQLite stores all text as TEXT regardless of length.'],
        ['Binary', 'BLOB, BINARY, VARBINARY', 'Raw bytes such as images or serialized data.'],
        ['Boolean', 'BOOLEAN, BOOL', 'SQLite uses 0 / 1; PostgreSQL has a native boolean type.'],
        ['Date / Time', 'DATE, TIME, DATETIME, TIMESTAMP', 'SQLite stores them as TEXT, INTEGER (epoch), or REAL (Julian day).'],
        ['JSON', 'JSON, JSONB', 'Native JSON columns in PostgreSQL, MySQL 8, and SQLite JSON functions.']
      ]},
      { type: 'code', title: 'Column type declarations', sql: "CREATE TABLE measurements (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  label VARCHAR(80) NOT NULL,\n  amount DECIMAL(10, 2) DEFAULT 0.00,\n  ratio REAL,\n  payload BLOB,\n  is_active BOOLEAN DEFAULT 1,\n  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);" },
      { type: 'note', text: 'SQLite uses dynamic typing with type affinity: a value can be stored in any column, but SQLite prefers the declared affinity. Choose strict types in PostgreSQL/MySQL for predictable validation.' }
    ]
  },
  {
    id: 'constraints',
    title: 'Constraints & Keys',
    group: 'Fundamentals',
    intro: 'Constraints enforce rules on data so the database stays accurate and consistent.',
    blocks: [
      { type: 'table', headers: ['Constraint', 'Meaning'], rows: [
        ['PRIMARY KEY', 'Uniquely identifies each row; implies NOT NULL and UNIQUE.'],
        ['FOREIGN KEY', 'Value must match a key in the referenced table (referential integrity).'],
        ['NOT NULL', 'Column cannot store NULL.'],
        ['UNIQUE', 'All non-NULL values in the column must be distinct.'],
        ['CHECK', 'Values must satisfy a boolean expression.'],
        ['DEFAULT', 'Value used when no value is supplied on INSERT.'],
        ['AUTOINCREMENT', 'Automatically generates increasing integer keys (SQLite; SERIAL/IDENTITY in others).']
      ]},
      { type: 'code', title: 'Table with multiple constraints', sql: "CREATE TABLE employees (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  email TEXT NOT NULL UNIQUE,\n  name TEXT NOT NULL,\n  salary REAL NOT NULL CHECK (salary >= 0),\n  department_id INTEGER,\n  hired_at TEXT DEFAULT CURRENT_TIMESTAMP,\n  FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL\n);" },
      { type: 'p', text: 'Foreign key actions define what happens when the referenced row is deleted or updated: RESTRICT (reject), CASCADE (delete/update child rows), SET NULL, SET DEFAULT, or NO ACTION.' }
    ]
  },
  {
    id: 'ddl',
    title: 'DDL: CREATE, ALTER, DROP, TRUNCATE',
    group: 'Commands',
    intro: 'Data Definition Language builds and modifies the structure of database objects.',
    blocks: [
      { type: 'p', text: 'CREATE builds databases, tables, indexes, views, triggers, schemas, and users. Syntax: CREATE OBJECT_TYPE name (...);' },
      { type: 'code', title: 'CREATE DATABASE / TABLE / INDEX / VIEW', sql: "-- Not supported in SQLite (use a separate .db file instead)\nCREATE DATABASE shop;\n\nCREATE TABLE products (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  price REAL NOT NULL,\n  category TEXT\n);\n\nCREATE INDEX idx_products_category ON products(category);\nCREATE UNIQUE INDEX idx_products_name ON products(name);\n\nCREATE VIEW expensive_products AS\nSELECT id, name, price FROM products WHERE price > 100;" },
      { type: 'code', title: 'ALTER TABLE', sql: "-- Add a column\nALTER TABLE products ADD COLUMN stock INTEGER DEFAULT 0;\n\n-- Rename a column or table\nALTER TABLE products RENAME COLUMN price TO unit_price;\nALTER TABLE products RENAME TO items;\n\n-- Drop a column (SQLite 3.35+, MySQL, PostgreSQL)\nALTER TABLE items DROP COLUMN stock;" },
      { type: 'code', title: 'DROP and TRUNCATE', sql: "DROP VIEW IF EXISTS expensive_products;\nDROP INDEX IF EXISTS idx_products_category;\nDROP TABLE IF EXISTS items;\n\n-- TRUNCATE removes all rows quickly (not available in SQLite)\n-- In SQLite use: DELETE FROM products;" },
      { type: 'note', text: 'DROP removes the object definition and data permanently. TRUNCATE removes only rows and usually resets auto-increment counters. Always double-check before dropping.' }
    ]
  },
  {
    id: 'insert',
    title: 'INSERT',
    group: 'Commands',
    intro: 'INSERT adds new rows to a table.',
    blocks: [
      { type: 'p', text: 'Syntax: INSERT INTO table (column1, column2, ...) VALUES (value1, value2, ...);' },
      { type: 'code', title: 'Insert single and multiple rows', sql: "INSERT INTO products (id, name, price, category)\nVALUES (1, 'Keyboard', 49.99, 'Electronics');\n\nINSERT INTO products (id, name, price, category) VALUES\n  (2, 'Mouse', 19.99, 'Electronics'),\n  (3, 'Desk', 199.00, 'Furniture'),\n  (4, 'Chair', 129.50, 'Furniture');" },
      { type: 'code', title: 'INSERT from a SELECT / RETURNING', sql: "-- Copy rows from another table\nINSERT INTO archive_products (id, name, price)\nSELECT id, name, price FROM products WHERE price < 20;\n\n-- RETURNING shows inserted values (SQLite 3.35+, PostgreSQL)\nINSERT INTO products (name, price) VALUES ('Lamp', 29.99)\nRETURNING id, name, price;" },
      { type: 'p', text: 'Related upsert commands: INSERT ... ON CONFLICT DO UPDATE (PostgreSQL/SQLite), INSERT ... ON DUPLICATE KEY UPDATE (MySQL), MERGE (SQL Server/Oracle), or REPLACE INTO.' }
    ]
  },
  {
    id: 'select',
    title: 'SELECT',
    group: 'Commands',
    intro: 'SELECT retrieves rows from a database. It is the most used SQL statement.',
    blocks: [
      { type: 'code', title: 'General SELECT syntax and clause order', sql: "SELECT [DISTINCT] columns, expressions [AS alias]\nFROM table [AS alias]\n[JOIN other_table ON condition]\n[WHERE row_condition]\n[GROUP BY columns]\n[HAVING group_condition]\n[ORDER BY columns [ASC | DESC]]\n[LIMIT count [OFFSET skip]];" },
      { type: 'code', title: 'Basic queries, aliases and DISTINCT', sql: "-- All columns\nSELECT * FROM products;\n\n-- Specific columns with aliases\nSELECT name AS product_name, price * 0.9 AS discounted_price\nFROM products;\n\n-- Unique values only\nSELECT DISTINCT category FROM products;" },
      { type: 'code', title: 'WHERE with comparison and logical operators', sql: "-- Operators: =, <> or !=, <, >, <=, >=, AND, OR, NOT\nSELECT name, price FROM products\nWHERE category = 'Electronics' AND price BETWEEN 20 AND 100;\n\n-- Pattern matching: % = any characters, _ = one character\nSELECT name FROM products WHERE name LIKE 'K%';\n\n-- Sets and NULL checks\nSELECT * FROM products\nWHERE category IN ('Furniture', 'Electronics')\n  AND price IS NOT NULL;" },
      { type: 'code', title: 'Sorting and pagination', sql: "SELECT name, price\nFROM products\nORDER BY price DESC, name ASC\nLIMIT 10 OFFSET 20;\n\n-- Fetch first 5 cheapest items\nSELECT name, price FROM products ORDER BY price ASC LIMIT 5;" },
      { type: 'table', headers: ['WHERE operator', 'Meaning'], rows: [
        ['=, <>, <, >, <=, >=' , 'Comparison (not equal is <> or !=).'],
        ['AND, OR, NOT', 'Combine or negate conditions.'],
        ['LIKE / ILIKE', 'Wildcard pattern match (% and _); ILIKE is case-insensitive.'],
        ['IN (...)', 'Matches any value in a list or subquery.'],
        ['BETWEEN a AND b', 'Inclusive range.'],
        ['IS NULL / IS NOT NULL', 'Test for NULL (never use = NULL).'],
        ['EXISTS (subquery)', 'True if the subquery returns at least one row.']
      ]}
    ]
  },
  {
    id: 'update-delete',
    title: 'UPDATE & DELETE',
    group: 'Commands',
    intro: 'UPDATE changes existing rows; DELETE removes rows. Both support a WHERE clause to limit affected rows.',
    blocks: [
      { type: 'code', title: 'UPDATE', sql: "-- Syntax: UPDATE table SET col = value WHERE condition;\nUPDATE products\nSET price = price * 0.90, category = 'Sale'\nWHERE category = 'Electronics';\n\n-- Preview with RETURNING (SQLite 3.35+, PostgreSQL)\nUPDATE products SET stock = 0 WHERE id = 3\nRETURNING id, name, stock;" },
      { type: 'code', title: 'DELETE', sql: "-- Syntax: DELETE FROM table WHERE condition;\nDELETE FROM products WHERE id = 4;\n\n-- Delete all rows (keeps table structure)\nDELETE FROM products;\n\n-- Safer check first\nSELECT COUNT(*) FROM products WHERE price < 0;\n-- then delete with the same WHERE" },
      { type: 'note', text: 'Omitting WHERE updates or deletes EVERY row in the table. Wrap risky operations in a transaction (BEGIN; ... ROLLBACK; or COMMIT;) so you can undo them.' }
    ]
  },
  {
    id: 'joins',
    title: 'JOINs',
    group: 'Commands',
    intro: 'JOIN combines rows from two or more tables using a related column.',
    blocks: [
      { type: 'table', headers: ['Join type', 'Result'], rows: [
        ['INNER JOIN (JOIN)', 'Only rows with a match in both tables.'],
        ['LEFT (OUTER) JOIN', 'All rows from the left table, matched rows from the right, NULL for no match.'],
        ['RIGHT (OUTER) JOIN', 'All rows from the right table, matched rows from the left, NULL for no match.'],
        ['FULL (OUTER) JOIN', 'All rows from both tables, NULLs where no match (not in SQLite).'],
        ['CROSS JOIN', 'Cartesian product: every row of left combined with every row of right.'],
        ['SELF JOIN', 'A table joined to itself, useful for hierarchies or comparisons.']
      ]},
      { type: 'code', title: 'INNER and LEFT JOIN', sql: "SELECT\n  c.name AS customer,\n  o.id AS order_id,\n  o.total\nFROM customers AS c\nINNER JOIN orders AS o ON o.customer_id = c.id\nORDER BY o.total DESC;\n\n-- Customers with or without orders\nSELECT c.name, o.id AS order_id\nFROM customers AS c\nLEFT JOIN orders AS o ON o.customer_id = c.id;" },
      { type: 'code', title: 'Multiple joins and self join', sql: "SELECT c.name, o.id, p.name AS product_name\nFROM customers c\nJOIN orders o ON o.customer_id = c.id\nJOIN order_items oi ON oi.order_id = o.id\nJOIN products p ON p.id = oi.product_id;\n\n-- Self join: employees and their managers\nSELECT e.name AS employee, m.name AS manager\nFROM employees e\nLEFT JOIN employees m ON e.manager_id = m.id;" }
    ]
  },
  {
    id: 'grouping',
    title: 'GROUP BY, HAVING & Aggregates',
    group: 'Commands',
    intro: 'Aggregate functions summarize many rows into a single value. GROUP BY splits rows into groups before aggregating.',
    blocks: [
      { type: 'table', headers: ['Function', 'Purpose'], rows: [
        ['COUNT(*)', 'Number of rows; COUNT(col) counts non-NULL values.'],
        ['SUM(col)', 'Total of numeric values.'],
        ['AVG(col)', 'Average of numeric values.'],
        ['MIN(col), MAX(col)', 'Smallest and largest value (numbers, text, or dates).'],
        ['GROUP_CONCAT(col, sep)', 'Join values from a group into one string (STRING_AGG in PostgreSQL).']
      ]},
      { type: 'code', title: 'GROUP BY with HAVING', sql: "SELECT category, COUNT(*) AS item_count, AVG(price) AS avg_price\nFROM products\nWHERE price > 0\nGROUP BY category\nHAVING COUNT(*) >= 2\nORDER BY avg_price DESC;" },
      { type: 'p', text: 'Clause order matters: WHERE filters individual rows before grouping; HAVING filters groups after GROUP BY. Every non-aggregated column in SELECT must appear in GROUP BY.' }
    ]
  },
  {
    id: 'subqueries-cte',
    title: 'Subqueries, CTEs & Set Operators',
    group: 'Advanced',
    intro: 'Compose complex logic from smaller queries.',
    blocks: [
      { type: 'code', title: 'Subqueries (IN, EXISTS, scalar)', sql: "-- Rows whose price is above the average\nSELECT name, price FROM products\nWHERE price > (SELECT AVG(price) FROM products);\n\n-- Customers who placed at least one order\nSELECT name FROM customers c\nWHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id);" },
      { type: 'code', title: 'Common Table Expression (WITH)', sql: "WITH expensive AS (\n  SELECT category, AVG(price) AS avg_price\n  FROM products\n  GROUP BY category\n)\nSELECT category, avg_price\nFROM expensive\nWHERE avg_price > 50;" },
      { type: 'code', title: 'UNION, UNION ALL, INTERSECT, EXCEPT', sql: "SELECT name FROM customers\nUNION\nSELECT name FROM suppliers;\n\n-- UNION removes duplicates; UNION ALL keeps them (faster)\nSELECT id FROM orders\nEXCEPT\nSELECT customer_id FROM archived_orders;" }
    ]
  },
  {
    id: 'window-functions',
    title: 'Window Functions',
    group: 'Advanced',
    intro: 'Window functions perform calculations across a set of rows related to the current row without collapsing rows like GROUP BY does.',
    blocks: [
      { type: 'code', title: 'OVER, PARTITION BY, ORDER BY', sql: "SELECT\n  name,\n  category,\n  price,\n  ROW_NUMBER() OVER (PARTITION BY category ORDER BY price DESC) AS rank_in_category,\n  AVG(price) OVER (PARTITION BY category) AS category_avg\nFROM products;" },
      { type: 'table', headers: ['Function', 'Purpose'], rows: [
        ['ROW_NUMBER()', 'Unique sequential number within each partition.'],
        ['RANK()', 'Rank with gaps for ties.'],
        ['DENSE_RANK()', 'Rank without gaps for ties.'],
        ['LAG(col), LEAD(col)', 'Value from the previous or next row.'],
        ['SUM/AVG/COUNT(col) OVER (...)', 'Running or partitioned aggregate.'],
        ['NTILE(n)', 'Distribute rows into n buckets.']
      ]}
    ]
  },
  {
    id: 'functions',
    title: 'Built-in Functions',
    group: 'Advanced',
    intro: 'SQL engines provide functions for strings, numbers, dates, and NULL handling. Names vary slightly by database.',
    blocks: [
      { type: 'table', headers: ['Category', 'Functions'], rows: [
        ['String', 'UPPER, LOWER, LENGTH, TRIM, LTRIM, RTRIM, SUBSTR / SUBSTRING, REPLACE, INSTR / POSITION, CONCAT, || (concat operator)'],
        ['Numeric', 'ABS, ROUND, CEIL / CEILING, FLOOR, MOD, POWER, SQRT, RANDOM'],
        ['Date / Time', 'CURRENT_DATE, CURRENT_TIME, CURRENT_TIMESTAMP, DATE, TIME, DATETIME, STRFTIME / TO_CHAR, EXTRACT(YEAR FROM d)'],
        ['NULL handling', 'COALESCE(a, b, ...) (first non-NULL), IFNULL / NVL, NULLIF(a, b), IIF / CASE'],
        ['Conditional', 'CASE WHEN cond THEN val ELSE other END']
      ]},
      { type: 'code', title: 'Function examples', sql: "SELECT\n  UPPER(name) AS upper_name,\n  ROUND(price, 2) AS rounded_price,\n  COALESCE(category, 'Uncategorized') AS category,\n  CASE WHEN price >= 100 THEN 'Premium' ELSE 'Standard' END AS tier\nFROM products;\n\nSELECT CURRENT_TIMESTAMP AS now, date('now', '-7 days') AS week_ago;" }
    ]
  },
  {
    id: 'transactions',
    title: 'Transactions & ACID',
    group: 'Advanced',
    intro: 'A transaction groups multiple statements so they either all succeed or all fail together.',
    blocks: [
      { type: 'list', items: [
        'Atomicity — all changes commit or none do.',
        'Consistency — database rules (constraints) remain valid.',
        'Isolation — concurrent transactions do not interfere improperly.',
        'Durability — committed changes survive crashes.'
      ]},
      { type: 'code', title: 'BEGIN, COMMIT, ROLLBACK, SAVEPOINT', sql: "BEGIN TRANSACTION;\nUPDATE accounts SET balance = balance - 100 WHERE id = 1;\nUPDATE accounts SET balance = balance + 100 WHERE id = 2;\n\n-- If everything is correct:\nCOMMIT;\n-- Otherwise: ROLLBACK;\n\n-- Named checkpoints inside a transaction\nSAVEPOINT before_fee;\nUPDATE accounts SET balance = balance - 5 WHERE id = 1;\nROLLBACK TO SAVEPOINT before_fee;\nCOMMIT;" }
    ]
  },
  {
    id: 'dcl',
    title: 'Access Control (DCL)',
    group: 'Administration',
    intro: 'DCL manages user accounts and permissions. Syntax varies between engines; SQLite relies on file permissions instead of users.',
    blocks: [
      { type: 'code', title: 'Users and privileges (PostgreSQL / MySQL / SQL Server)', sql: "CREATE USER analyst WITH PASSWORD 'strong_password';\nGRANT SELECT ON products TO analyst;\nGRANT SELECT, INSERT, UPDATE ON orders TO analyst;\nREVOKE UPDATE ON orders FROM analyst;\nDROP USER analyst;" },
      { type: 'table', headers: ['Privilege', 'Allows'], rows: [
        ['SELECT', 'Reading data.'],
        ['INSERT', 'Adding rows.'],
        ['UPDATE', 'Modifying rows.'],
        ['DELETE', 'Removing rows.'],
        ['CREATE / ALTER / DROP', 'Changing schema objects.'],
        ['ALL PRIVILEGES', 'Every privilege on the object.']
      ]}
    ]
  },
  {
    id: 'sqlite-editor',
    title: 'SQLite & This Editor',
    group: 'Administration',
    intro: 'The editor runs SQL standalone in your browser using an embedded SQLite engine. Connecting to a local Node.js server is an optional separate mode.',
    blocks: [
      { type: 'table', headers: ['Mode', 'How it works'], rows: [
        ['Standalone SQLite (default)', 'SQLite compiled to WebAssembly runs directly in the browser. No server, no install, no internet. Changes are kept in browser storage; Open .db / Save .db loads or exports a standard SQLite file.'],
        ['Node.js Local Server (optional)', 'Run npm start in the editor folder, then switch to Node.js Local Server in the Database dialog to query SQLite files or MySQL / PostgreSQL through the local server.']
      ]},
      { type: 'code', title: 'Useful SQLite PRAGMA statements', sql: "PRAGMA table_info(products);      -- Columns of a table\nPRAGMA foreign_key_list(orders);  -- Foreign keys\nPRAGMA index_list(products);      -- Indexes\nPRAGMA integrity_check;           -- Verify database health\nSELECT sqlite_version();" },
      { type: 'table', headers: ['Feature', 'How to use it here'], rows: [
        ['Run query', 'Press Ctrl+Enter (or Cmd+Enter) or click Run.'],
        ['Multiple statements', 'Separate statements with ; — each result set gets its own Result tab.'],
        ['Schema browser', 'Click a table to expand columns; double-click a table to insert SELECT *; click a column to insert its name.'],
        ['Database dialog', 'Click Database to switch modes, open/save/reset the local .db file, or configure the optional Node.js server.'],
        ['Server files', 'In server mode, relative SQLite paths like app.db resolve inside the editor folder; absolute paths work too; :memory: is temporary.'],
        ['Export', 'Click Export CSV to download the current result set.'],
        ['History', 'The History tab stores recent queries; click one to load it into the editor.']
      ]},
      { type: 'note', text: 'To enable MySQL or PostgreSQL in server mode, install the optional driver with npm install mysql2 or npm install pg, then restart the Node.js server.' }
    ]
  }
];
