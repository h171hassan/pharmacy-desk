-- Differential sync for invoices and returns.
--
-- The cloud schema has no updated_at/deleted_at on sales, so a change log is
-- the only way to answer "what changed since the other device last pulled".
-- One row per changed row in sync_changes; the pull endpoint reads it as a
-- cursor feed and always ships the full invoice with its lines.
CREATE TRIGGER IF NOT EXISTS sync_sales_ai AFTER INSERT ON sales BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('sales',NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_sales_au AFTER UPDATE ON sales BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('sales',NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_sales_ad AFTER DELETE ON sales BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('sales',OLD.id,1,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_sale_items_ai AFTER INSERT ON sale_items BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('sale_items',NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_sale_items_au AFTER UPDATE ON sale_items BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('sale_items',NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_returns_ai AFTER INSERT ON returns BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('returns',NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_returns_au AFTER UPDATE ON returns BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('returns',NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_returns_ad AFTER DELETE ON returns BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('returns',OLD.id,1,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS sync_return_items_ai AFTER INSERT ON return_items BEGIN INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('return_items',NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
