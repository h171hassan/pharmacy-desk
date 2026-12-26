-- دليل الحسابات الافتراضي (نفس دليل النسخة السحابية).
-- بيتزرع عند إنشاء القاعدة، وINSERT OR IGNORE فإعادة التشغيل آمنة.
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'1000','الأصول','asset');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'1010','النقدية والخزنة','asset');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'1020','البنك والمحافظ والكروت','asset');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'1030','المخزون','asset');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'1040','ذمم العملاء (آجل)','asset');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'1050','مستحقات التأمين','asset');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'2000','الخصوم','liability');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'2010','ذمم الموردين','liability');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'2020','رواتب مستحقة','liability');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'3000','حقوق الملكية','equity');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'3010','رأس المال','equity');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'3020','الأرباح المحتجزة','equity');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'4000','الإيرادات','revenue');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'4010','مبيعات الأدوية','revenue');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'4020','إيرادات توصيل وأخرى','revenue');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'5000','المصروفات','expense');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'5010','تكلفة البضاعة المباعة','expense');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'5020','مصروفات تشغيل','expense');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'5030','رواتب وعمولات','expense');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'5040','خصومات ومرتجعات','expense');
INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(1,'5050','خصومات المشتريات','expense');
