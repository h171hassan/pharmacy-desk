CREATE TABLE _cf_KV (
        key TEXT PRIMARY KEY,
        value BLOB
      ) WITHOUT ROWID;
CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN('owner','manager','pharmacist','cashier')),phone TEXT DEFAULT'',active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP, branch_id INTEGER REFERENCES branches(id), job_title TEXT DEFAULT'', salary REAL DEFAULT 0, commission_percent REAL DEFAULT 0, hire_date TEXT DEFAULT'', tenant_id INTEGER NOT NULL DEFAULT 1, is_super INTEGER NOT NULL DEFAULT 0, pin_hash TEXT DEFAULT '', avatar TEXT DEFAULT '');
CREATE TABLE sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),expires_at TEXT NOT NULL);
CREATE TABLE suppliers(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT DEFAULT'',email TEXT DEFAULT'',address TEXT DEFAULT'',balance REAL DEFAULT 0,bonus_terms TEXT DEFAULT'',active INTEGER DEFAULT 1, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE products(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,barcode TEXT DEFAULT'',active_ingredient TEXT DEFAULT'',category TEXT DEFAULT'أدوية',form TEXT DEFAULT'أقراص',manufacturer TEXT DEFAULT'',price_box REAL DEFAULT 0,price_strip REAL DEFAULT 0,strips_per_box INTEGER DEFAULT 1,min_stock INTEGER DEFAULT 5,requires_rx INTEGER DEFAULT 0,controlled INTEGER DEFAULT 0,active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP, image_url TEXT DEFAULT'', description TEXT DEFAULT'', online INTEGER DEFAULT 1, tenant_id INTEGER NOT NULL DEFAULT 1, tablets_per_strip INTEGER DEFAULT 10, price_tablet REAL DEFAULT 0, unit_kind TEXT DEFAULT '', units_per_box REAL DEFAULT 0, price_unit REAL DEFAULT 0, row_version INTEGER DEFAULT 1);
CREATE TABLE batches(id INTEGER PRIMARY KEY AUTOINCREMENT,product_id INTEGER NOT NULL REFERENCES products(id),supplier_id INTEGER REFERENCES suppliers(id),batch_no TEXT DEFAULT'',expiry_date TEXT NOT NULL,qty_strips REAL DEFAULT 0,cost_strip REAL DEFAULT 0,bonus_qty REAL DEFAULT 0,received_at TEXT DEFAULT CURRENT_TIMESTAMP, branch_id INTEGER REFERENCES branches(id), tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE customers(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT DEFAULT'',address TEXT DEFAULT'',credit_limit REAL DEFAULT 0,balance REAL DEFAULT 0,notes TEXT DEFAULT'',active INTEGER DEFAULT 1, loyalty_points INTEGER DEFAULT 0, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE insurance_companies(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT DEFAULT'',coverage_percent REAL DEFAULT 80,active INTEGER DEFAULT 1, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE shifts(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),opened_at TEXT DEFAULT CURRENT_TIMESTAMP,closed_at TEXT,opening_cash REAL DEFAULT 0,expected_cash REAL DEFAULT 0,counted_cash REAL,difference REAL,status TEXT DEFAULT'open', branch_id INTEGER REFERENCES branches(id), tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE sales(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,customer_id INTEGER REFERENCES customers(id),cashier_id INTEGER REFERENCES users(id),shift_id INTEGER REFERENCES shifts(id),status TEXT DEFAULT'completed',held_name TEXT DEFAULT'',subtotal REAL DEFAULT 0,discount REAL DEFAULT 0,total REAL DEFAULT 0,paid_cash REAL DEFAULT 0,paid_card REAL DEFAULT 0,paid_wallet REAL DEFAULT 0,paid_credit REAL DEFAULT 0,paid_insurance REAL DEFAULT 0,insurance_company_id INTEGER REFERENCES insurance_companies(id),created_at TEXT DEFAULT CURRENT_TIMESTAMP, branch_id INTEGER REFERENCES branches(id), coupon_code TEXT DEFAULT'', loyalty_discount REAL DEFAULT 0, loyalty_points_earned INTEGER DEFAULT 0, client_uuid TEXT DEFAULT '', tenant_id INTEGER NOT NULL DEFAULT 1, tax_amount REAL DEFAULT 0, tax_rate REAL DEFAULT 0, rounding_amount REAL DEFAULT 0, offer_discount REAL DEFAULT 0, manual_discount REAL DEFAULT 0, coupon_discount REAL DEFAULT 0, discount_percent REAL DEFAULT 0, credit_paid REAL DEFAULT 0, credit_returned REAL DEFAULT 0);
CREATE TABLE sale_items(id INTEGER PRIMARY KEY AUTOINCREMENT,sale_id INTEGER NOT NULL REFERENCES sales(id),product_id INTEGER NOT NULL REFERENCES products(id),batch_id INTEGER REFERENCES batches(id),qty_strips REAL NOT NULL,unit_price REAL NOT NULL,cost_strip REAL DEFAULT 0,returned_qty REAL DEFAULT 0, tenant_id INTEGER NOT NULL DEFAULT 1, price_before REAL, discount_amount REAL DEFAULT 0, discount_percent REAL DEFAULT 0, price_after REAL, offer_share REAL DEFAULT 0, manual_share REAL DEFAULT 0, coupon_share REAL DEFAULT 0, loyalty_share REAL DEFAULT 0, unit TEXT DEFAULT '', qty_units REAL DEFAULT 0, unit_factor REAL DEFAULT 1);
CREATE TABLE returns(id INTEGER PRIMARY KEY AUTOINCREMENT,sale_id INTEGER NOT NULL REFERENCES sales(id),total REAL DEFAULT 0,reason TEXT DEFAULT'',created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1, refund_method TEXT DEFAULT 'cash', code TEXT DEFAULT '');
CREATE TABLE return_items(id INTEGER PRIMARY KEY AUTOINCREMENT,return_id INTEGER NOT NULL REFERENCES returns(id),sale_item_id INTEGER NOT NULL,qty_strips REAL NOT NULL,amount REAL NOT NULL, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE purchase_orders(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,supplier_id INTEGER REFERENCES suppliers(id),status TEXT DEFAULT'draft',total REAL DEFAULT 0,bonus_total REAL DEFAULT 0,created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,received_at TEXT, branch_id INTEGER REFERENCES branches(id), tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE po_items(id INTEGER PRIMARY KEY AUTOINCREMENT,po_id INTEGER NOT NULL REFERENCES purchase_orders(id),product_id INTEGER NOT NULL REFERENCES products(id),qty_boxes REAL DEFAULT 0,bonus_boxes REAL DEFAULT 0,cost_box REAL DEFAULT 0,batch_no TEXT DEFAULT'',expiry_date TEXT DEFAULT'', tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE supplier_payments(id INTEGER PRIMARY KEY AUTOINCREMENT,supplier_id INTEGER NOT NULL REFERENCES suppliers(id),amount REAL NOT NULL,method TEXT DEFAULT'cash',note TEXT DEFAULT'',created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE customer_payments(id INTEGER PRIMARY KEY AUTOINCREMENT,customer_id INTEGER NOT NULL REFERENCES customers(id),amount REAL NOT NULL,method TEXT DEFAULT'cash',note TEXT DEFAULT'',created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE claims(id INTEGER PRIMARY KEY AUTOINCREMENT,company_id INTEGER NOT NULL REFERENCES insurance_companies(id),sale_id INTEGER REFERENCES sales(id),amount REAL DEFAULT 0,status TEXT DEFAULT'pending',reference TEXT DEFAULT'',created_at TEXT DEFAULT CURRENT_TIMESTAMP,settled_at TEXT, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE chronic_meds(id INTEGER PRIMARY KEY AUTOINCREMENT,customer_id INTEGER NOT NULL REFERENCES customers(id),product_id INTEGER NOT NULL REFERENCES products(id),dose TEXT DEFAULT'',refill_days INTEGER DEFAULT 30,next_refill TEXT NOT NULL,active INTEGER DEFAULT 1,last_dispensed TEXT, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE expenses(id INTEGER PRIMARY KEY AUTOINCREMENT,category TEXT DEFAULT'تشغيل',amount REAL NOT NULL,method TEXT DEFAULT'cash',note TEXT DEFAULT'',shift_id INTEGER REFERENCES shifts(id),created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP, branch_id INTEGER REFERENCES branches(id), tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE stock_movements(id INTEGER PRIMARY KEY AUTOINCREMENT,product_id INTEGER NOT NULL,batch_id INTEGER,type TEXT NOT NULL,qty_strips REAL NOT NULL,note TEXT DEFAULT'',created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP, branch_id INTEGER REFERENCES branches(id), tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE stocktakes(id INTEGER PRIMARY KEY AUTOINCREMENT,status TEXT DEFAULT'open',created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,closed_at TEXT, branch_id INTEGER REFERENCES branches(id), tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE stocktake_items(id INTEGER PRIMARY KEY AUTOINCREMENT,stocktake_id INTEGER NOT NULL REFERENCES stocktakes(id),batch_id INTEGER NOT NULL,system_qty REAL NOT NULL,counted_qty REAL,difference REAL, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE branches(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,address TEXT DEFAULT'',phone TEXT DEFAULT'',active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP, code TEXT DEFAULT'', manager_id INTEGER REFERENCES users(id), opening_hours TEXT DEFAULT'', notes TEXT DEFAULT'', tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE offers(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,description TEXT DEFAULT'',discount_percent REAL DEFAULT 0,product_id INTEGER REFERENCES products(id),category TEXT DEFAULT'',starts_at TEXT DEFAULT'',ends_at TEXT DEFAULT'',active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE loyalty_tx(id INTEGER PRIMARY KEY AUTOINCREMENT,customer_id INTEGER NOT NULL REFERENCES customers(id),points INTEGER NOT NULL,type TEXT NOT NULL,note TEXT DEFAULT'',created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE delivery_agents(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT DEFAULT'',area TEXT DEFAULT'',active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE online_orders(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,customer_name TEXT NOT NULL,phone TEXT NOT NULL,address TEXT DEFAULT'',branch_id INTEGER REFERENCES branches(id),status TEXT DEFAULT'new',subtotal REAL DEFAULT 0,discount REAL DEFAULT 0,coupon_code TEXT DEFAULT'',loyalty_discount REAL DEFAULT 0,loyalty_points_used INTEGER DEFAULT 0,delivery_fee REAL DEFAULT 0,total REAL DEFAULT 0,payment_method TEXT DEFAULT'cod',insurance_company_id INTEGER REFERENCES insurance_companies(id),insurance_note TEXT DEFAULT'',agent_id INTEGER REFERENCES delivery_agents(id),note TEXT DEFAULT'',source TEXT DEFAULT'store',rx_id INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE online_order_items(id INTEGER PRIMARY KEY AUTOINCREMENT,order_id INTEGER NOT NULL REFERENCES online_orders(id),product_id INTEGER NOT NULL REFERENCES products(id),batch_id INTEGER REFERENCES batches(id),qty_strips REAL NOT NULL,unit_price REAL NOT NULL, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE rx_requests(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,customer_name TEXT NOT NULL,phone TEXT NOT NULL,address TEXT DEFAULT'',branch_id INTEGER REFERENCES branches(id),image_data TEXT DEFAULT'',note TEXT DEFAULT'',insurance_company_id INTEGER REFERENCES insurance_companies(id),insurance_card TEXT DEFAULT'',status TEXT DEFAULT'pending',pharmacist_note TEXT DEFAULT'',order_id INTEGER REFERENCES online_orders(id),reviewed_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,reviewed_at TEXT, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE complaints(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,name TEXT NOT NULL,phone TEXT NOT NULL,type TEXT DEFAULT'شكوى',message TEXT NOT NULL,status TEXT DEFAULT'new',reply TEXT DEFAULT'',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE stock_transfers(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,from_branch_id INTEGER NOT NULL REFERENCES branches(id),to_branch_id INTEGER NOT NULL REFERENCES branches(id),status TEXT DEFAULT'pending',note TEXT DEFAULT'',created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,shipped_at TEXT,received_at TEXT, approved_by INTEGER, approved_at TEXT, requested_by INTEGER, tenant_id INTEGER NOT NULL DEFAULT 1, reject_reason TEXT DEFAULT '', resolved_role TEXT DEFAULT '');
CREATE TABLE stock_transfer_items(id INTEGER PRIMARY KEY AUTOINCREMENT,transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id),product_id INTEGER NOT NULL,batch_id INTEGER,qty_strips REAL NOT NULL,dest_batch_id INTEGER, received_qty REAL DEFAULT 0, damaged_qty REAL DEFAULT 0, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE branch_prices(id INTEGER PRIMARY KEY AUTOINCREMENT,branch_id INTEGER NOT NULL REFERENCES branches(id),product_id INTEGER NOT NULL REFERENCES products(id),price_box REAL,price_strip REAL, tenant_id INTEGER NOT NULL DEFAULT 1,UNIQUE(branch_id,product_id));
CREATE TABLE user_branches(user_id INTEGER NOT NULL REFERENCES users(id),branch_id INTEGER NOT NULL REFERENCES branches(id), tenant_id INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(user_id,branch_id));
CREATE TABLE controlled_register(id INTEGER PRIMARY KEY AUTOINCREMENT,product_id INTEGER NOT NULL,batch_id INTEGER,branch_id INTEGER,type TEXT NOT NULL,qty_strips REAL NOT NULL,balance_after REAL,patient_name TEXT DEFAULT'',doctor_name TEXT DEFAULT'',rx_no TEXT DEFAULT'',sale_id INTEGER,note TEXT DEFAULT'',created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE journal_entries(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,entry_date TEXT DEFAULT CURRENT_DATE,branch_id INTEGER,source TEXT DEFAULT'manual',ref TEXT DEFAULT'',description TEXT DEFAULT'',created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE journal_lines(id INTEGER PRIMARY KEY AUTOINCREMENT,entry_id INTEGER NOT NULL REFERENCES journal_entries(id),account_code TEXT NOT NULL,debit REAL DEFAULT 0,credit REAL DEFAULT 0,note TEXT DEFAULT'', tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE attendance(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,branch_id INTEGER,work_date TEXT DEFAULT CURRENT_DATE,clock_in TEXT,clock_out TEXT,status TEXT DEFAULT'present',note TEXT DEFAULT'', tenant_id INTEGER NOT NULL DEFAULT 1,UNIQUE(user_id,work_date));
CREATE TABLE payrolls(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,branch_id INTEGER,period TEXT NOT NULL,base_salary REAL DEFAULT 0,commission REAL DEFAULT 0,bonus REAL DEFAULT 0,deductions REAL DEFAULT 0,net REAL DEFAULT 0,status TEXT DEFAULT'draft',paid_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1, absence_deduction REAL DEFAULT 0, payment_method TEXT DEFAULT '',UNIQUE(user_id,period));
CREATE TABLE audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,user_name TEXT DEFAULT'',branch_id INTEGER,action TEXT NOT NULL,entity TEXT DEFAULT'',entity_id TEXT DEFAULT'',details TEXT DEFAULT'',created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1, ip TEXT);
CREATE TABLE notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,role TEXT DEFAULT'',branch_id INTEGER,title TEXT NOT NULL,body TEXT DEFAULT'',type TEXT DEFAULT'info',is_read INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1, target_tab TEXT DEFAULT '', target_id TEXT DEFAULT '', dedupe_key TEXT DEFAULT '');
CREATE TABLE backups(id INTEGER PRIMARY KEY AUTOINCREMENT,label TEXT DEFAULT'',kind TEXT DEFAULT'manual',period TEXT DEFAULT'',size INTEGER DEFAULT 0,data TEXT NOT NULL,created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER NOT NULL DEFAULT 1);
CREATE TABLE licenses(id INTEGER PRIMARY KEY AUTOINCREMENT,license_uid TEXT UNIQUE NOT NULL,client_name TEXT NOT NULL,place_name TEXT DEFAULT'',plan TEXT DEFAULT'standard',license_key TEXT NOT NULL,status TEXT DEFAULT'active',expires_at TEXT DEFAULT'',max_branches INTEGER DEFAULT 0,max_users INTEGER DEFAULT 0,max_activations INTEGER DEFAULT 1,features TEXT DEFAULT'',notes TEXT DEFAULT'',issued_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER DEFAULT 1, license_type TEXT DEFAULT 'cloud', owner_name TEXT DEFAULT '', owner_email TEXT DEFAULT '', owner_password_hash TEXT DEFAULT '', price REAL DEFAULT 0, addon_branches INTEGER DEFAULT 0, addon_devices INTEGER DEFAULT 0, addon_amount REAL DEFAULT 0, plan_id TEXT);
CREATE TABLE license_activations(id INTEGER PRIMARY KEY AUTOINCREMENT,license_uid TEXT NOT NULL,install_id TEXT NOT NULL,device_name TEXT DEFAULT'',client_name TEXT DEFAULT'',status TEXT DEFAULT'active',first_seen_at TEXT DEFAULT CURRENT_TIMESTAMP,last_seen_at TEXT DEFAULT CURRENT_TIMESTAMP, tenant_id INTEGER, user_id INTEGER, user_email TEXT DEFAULT '',UNIQUE(license_uid,install_id));
CREATE TABLE installation(id INTEGER PRIMARY KEY CHECK(id=1),install_id TEXT DEFAULT'',license_uid TEXT DEFAULT'',license_key TEXT DEFAULT'',client_name TEXT DEFAULT'',plan TEXT DEFAULT'',expires_at TEXT DEFAULT'',max_branches INTEGER DEFAULT 0,max_users INTEGER DEFAULT 0,features TEXT DEFAULT'',grandfather INTEGER DEFAULT 0,activated_at TEXT,last_validated_at TEXT,grace_days INTEGER DEFAULT 14);
CREATE TABLE tenants(id INTEGER PRIMARY KEY AUTOINCREMENT,slug TEXT UNIQUE NOT NULL,name TEXT NOT NULL,status TEXT DEFAULT'active',plan TEXT DEFAULT'grandfather',license_uid TEXT DEFAULT'',expires_at TEXT DEFAULT'',max_branches INTEGER DEFAULT 0,max_users INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT, disable_reason TEXT DEFAULT '', disabled_at TEXT, disabled_key TEXT DEFAULT '', activation_required INTEGER DEFAULT 1, max_devices INTEGER DEFAULT 5, delete_requested_at TEXT, delete_scheduled_at TEXT, delete_reason TEXT DEFAULT '', delete_prev_status TEXT DEFAULT '', code TEXT, barcode_prefix TEXT);
CREATE TABLE "settings"(tenant_id INTEGER NOT NULL DEFAULT 1,key TEXT NOT NULL,value TEXT,PRIMARY KEY(tenant_id,key));
CREATE TABLE "accounts"(id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id INTEGER NOT NULL DEFAULT 1,code TEXT NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,parent_code TEXT DEFAULT'',active INTEGER DEFAULT 1,UNIQUE(tenant_id,code));
CREATE TABLE "coupons"(id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id INTEGER NOT NULL DEFAULT 1,code TEXT NOT NULL,discount_percent REAL DEFAULT 0,discount_amount REAL DEFAULT 0,min_total REAL DEFAULT 0,max_uses INTEGER DEFAULT 0,used_count INTEGER DEFAULT 0,expires_at TEXT DEFAULT'',active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(tenant_id,code));
CREATE TABLE warehouses(id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id INTEGER DEFAULT 1,branch_id INTEGER,name TEXT NOT NULL,active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE notification_reads(id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id INTEGER NOT NULL DEFAULT 1,notification_id INTEGER NOT NULL,user_id INTEGER NOT NULL,read_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(tenant_id,notification_id,user_id));
CREATE TABLE revoked_licenses(
  license_uid TEXT PRIMARY KEY,
  tenant_id INTEGER,
  client_name TEXT DEFAULT '',
  revoked_at TEXT DEFAULT CURRENT_TIMESTAMP,
  reason TEXT DEFAULT ''
);
CREATE TABLE api_rate(key TEXT NOT NULL, window TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(key,window));
CREATE TABLE absences(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL DEFAULT 1,
  user_id INTEGER NOT NULL,
  branch_id INTEGER,
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'absent',
  paid INTEGER DEFAULT 0,
  days REAL DEFAULT 0,
  note TEXT DEFAULT '',
  created_by INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE salary_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL DEFAULT 1,
  user_id INTEGER NOT NULL,
  period TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'bonus',
  label TEXT DEFAULT '',
  amount REAL NOT NULL DEFAULT 0,
  note TEXT DEFAULT '',
  created_by INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE app_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  version TEXT NOT NULL,
  version_code INTEGER NOT NULL DEFAULT 0,
  url TEXT,
  notes TEXT,
  size INTEGER,
  sha256 TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
, verified INTEGER DEFAULT 0, file_id TEXT);
CREATE TABLE device_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL DEFAULT 1,
  user_id INTEGER,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android',
  token TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE push_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL DEFAULT 1,
  device_id TEXT NOT NULL,
  type TEXT DEFAULT '',
  ref_id TEXT DEFAULT '',
  title TEXT DEFAULT '',
  body TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE credit_overrides(id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id INTEGER NOT NULL DEFAULT 1,sale_id INTEGER,customer_id INTEGER,approved_by INTEGER,approved_by_name TEXT DEFAULT '',approved_at TEXT DEFAULT CURRENT_TIMESTAMP,credit_limit REAL DEFAULT 0,balance_before REAL DEFAULT 0,credit_amount REAL DEFAULT 0,balance_after REAL DEFAULT 0,note TEXT DEFAULT '');
CREATE TABLE plans(id TEXT PRIMARY KEY,name_ar TEXT NOT NULL,days INTEGER NOT NULL DEFAULT 0,price REAL NOT NULL DEFAULT 0,currency TEXT DEFAULT 'EGP',max_branches INTEGER NOT NULL DEFAULT 1,max_users INTEGER NOT NULL DEFAULT 5,max_devices INTEGER NOT NULL DEFAULT 2,addon_branch_price REAL DEFAULT 0,addon_device_price REAL DEFAULT 0,addon_mode TEXT DEFAULT 'monthly',sort INTEGER DEFAULT 0,active INTEGER DEFAULT 1);
CREATE TABLE telegram_link_codes (
  code_hash TEXT PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE telegram_user_links (
  chat_id TEXT PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  linked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(tenant_id,user_id)
);
CREATE INDEX idx_batches_branch ON batches(branch_id,product_id,expiry_date);  
CREATE INDEX idx_sales_branch ON sales(branch_id,created_at);  
CREATE INDEX idx_audit_created ON audit_log(created_at);  
CREATE INDEX idx_journal_date ON journal_entries(entry_date);  
CREATE UNIQUE INDEX idx_sales_client_uuid ON sales(client_uuid) WHERE client_uuid<>'';  
CREATE INDEX idx_backups_period ON backups(period,kind);  
CREATE INDEX idx_users_tenant ON users(tenant_id);  
CREATE INDEX idx_suppliers_tenant ON suppliers(tenant_id);  
CREATE INDEX idx_products_tenant ON products(tenant_id);  
CREATE INDEX idx_batches_tenant ON batches(tenant_id);  
CREATE INDEX idx_customers_tenant ON customers(tenant_id);  
CREATE INDEX idx_insurance_companies_tenant ON insurance_companies(tenant_id);  
CREATE INDEX idx_shifts_tenant ON shifts(tenant_id);  
CREATE INDEX idx_sales_tenant ON sales(tenant_id);  
CREATE INDEX idx_sale_items_tenant ON sale_items(tenant_id);  
CREATE INDEX idx_returns_tenant ON returns(tenant_id);  
CREATE INDEX idx_return_items_tenant ON return_items(tenant_id);  
CREATE INDEX idx_purchase_orders_tenant ON purchase_orders(tenant_id);  
CREATE INDEX idx_po_items_tenant ON po_items(tenant_id);  
CREATE INDEX idx_supplier_payments_tenant ON supplier_payments(tenant_id);  
CREATE INDEX idx_customer_payments_tenant ON customer_payments(tenant_id);  
CREATE INDEX idx_claims_tenant ON claims(tenant_id);  
CREATE INDEX idx_chronic_meds_tenant ON chronic_meds(tenant_id);  
CREATE INDEX idx_expenses_tenant ON expenses(tenant_id);  
CREATE INDEX idx_stock_movements_tenant ON stock_movements(tenant_id);  
CREATE INDEX idx_stocktakes_tenant ON stocktakes(tenant_id);  
CREATE INDEX idx_stocktake_items_tenant ON stocktake_items(tenant_id);  
CREATE INDEX idx_branches_tenant ON branches(tenant_id);  
CREATE INDEX idx_offers_tenant ON offers(tenant_id);  
CREATE INDEX idx_delivery_agents_tenant ON delivery_agents(tenant_id);  
CREATE INDEX idx_online_orders_tenant ON online_orders(tenant_id);  
CREATE INDEX idx_online_order_items_tenant ON online_order_items(tenant_id);  
CREATE INDEX idx_rx_requests_tenant ON rx_requests(tenant_id);  
CREATE INDEX idx_complaints_tenant ON complaints(tenant_id);  
CREATE INDEX idx_stock_transfers_tenant ON stock_transfers(tenant_id);  
CREATE INDEX idx_stock_transfer_items_tenant ON stock_transfer_items(tenant_id);  
CREATE INDEX idx_branch_prices_tenant ON branch_prices(tenant_id);  
CREATE INDEX idx_user_branches_tenant ON user_branches(tenant_id);  
CREATE INDEX idx_controlled_register_tenant ON controlled_register(tenant_id);  
CREATE INDEX idx_journal_entries_tenant ON journal_entries(tenant_id);  
CREATE INDEX idx_journal_lines_tenant ON journal_lines(tenant_id);  
CREATE INDEX idx_attendance_tenant ON attendance(tenant_id);  
CREATE INDEX idx_payrolls_tenant ON payrolls(tenant_id);  
CREATE INDEX idx_audit_log_tenant ON audit_log(tenant_id);  
CREATE INDEX idx_notifications_tenant ON notifications(tenant_id);  
CREATE INDEX idx_backups_tenant ON backups(tenant_id);  
CREATE INDEX idx_loyalty_tx_tenant ON loyalty_tx(tenant_id);  
CREATE INDEX idx_settings_tenant ON settings(tenant_id);  
CREATE INDEX idx_accounts_tenant ON accounts(tenant_id);  
CREATE INDEX idx_coupons_tenant ON coupons(tenant_id);  
CREATE INDEX idx_tenants_expires ON tenants(expires_at);  
CREATE INDEX idx_licenses_tenant ON licenses(tenant_id);  
CREATE INDEX idx_licenses_uid ON licenses(license_uid);  
CREATE INDEX idx_activations_tenant ON license_activations(tenant_id,status);  
CREATE INDEX idx_activations_license ON license_activations(license_uid,status);  
CREATE UNIQUE INDEX idx_notifications_dedupe ON notifications(tenant_id,dedupe_key) WHERE dedupe_key<>'';  
CREATE INDEX idx_notification_reads_user ON notification_reads(tenant_id,user_id,notification_id);  
CREATE INDEX idx_tenants_delete_due ON tenants(status,delete_scheduled_at);  
CREATE INDEX idx_api_rate_window ON api_rate(window);  
CREATE INDEX idx_absences_user ON absences(tenant_id,user_id,from_date);  
CREATE UNIQUE INDEX idx_products_barcode_tenant ON products(tenant_id,barcode) WHERE barcode IS NOT NULL AND TRIM(barcode)<>'';  
CREATE INDEX idx_salary_items_user ON salary_items(tenant_id,user_id,period);  
CREATE UNIQUE INDEX idx_journal_src_ref ON journal_entries(tenant_id,source,ref) WHERE TRIM(COALESCE(ref,''))<>'';  
CREATE INDEX idx_app_releases_platform ON app_releases(platform, id DESC);  
CREATE UNIQUE INDEX ux_device_tokens ON device_tokens(tenant_id, device_id);  
CREATE INDEX ix_device_tokens_tenant ON device_tokens(tenant_id, active);  
CREATE INDEX ix_push_queue_device ON push_queue(device_id, id);  
CREATE INDEX ix_push_queue_created ON push_queue(created_at);  
CREATE UNIQUE INDEX idx_tenants_code ON tenants(code);  
CREATE UNIQUE INDEX idx_tenants_bcprefix ON tenants(barcode_prefix);  
CREATE INDEX idx_credit_overrides_tenant ON credit_overrides(tenant_id,sale_id);  
CREATE INDEX telegram_link_codes_owner_expiry_idx
  ON telegram_link_codes(tenant_id,user_id,expires_at);  
CREATE INDEX telegram_user_links_owner_idx
  ON telegram_user_links(tenant_id,user_id);  
