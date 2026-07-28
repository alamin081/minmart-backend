const http = require('http');

const productId = 150;

const options = {
  hostname: 'localhost',
  port: 3000,
  path: `/api/v1/product-display/product/${productId}`,
  method: 'GET',
};

const req = http.request(options, (res) => {
  let data = '';
  res.on('data', (chunk) => data += chunk);
  res.on('end', () => {
    try {
      const wrapper = JSON.parse(data);
      const json = wrapper.data || wrapper;
      console.log('=== RESOLVED DISPLAY RESPONSE ===');
      console.log('product_id:', json.product_id);
      console.log('product_name:', json.product_name);
      console.log('product_type:', json.product_type);
      
      console.log('\n=== SECTIONS ===');
      const sections = json.layout_config?.sections || [];
      console.log('Total sections:', sections.length);
      for (const s of sections) {
        const fieldCount = s.fields?.length || 0;
        const hasHide = s.hide_field_label ? ' [HIDE_FIELD_LABEL]' : '';
        console.log(`  [${s.type}] "${s.title}" — ${fieldCount} fields${hasHide}`);
        if (s.fields) {
          for (const f of s.fields) {
            const val = json.resolved_values[f];
            const display = typeof val === 'string' ? val.slice(0, 80) : JSON.stringify(val);
            console.log(`    - ${f}: ${display}`);
          }
        }
      }
      
      console.log('\n=== RESOLVED VALUES (all keys) ===');
      console.log(Object.keys(json.resolved_values || {}));
      
      console.log('\n=== CUSTOM ATTRIBUTES ===');
      console.log(JSON.stringify(json.custom_attributes, null, 2));
    } catch (e) {
      console.log('Error:', e.message);
      console.log('Raw:', data.slice(0, 1000));
    }
  });
});

req.on('error', (e) => console.error('Request error:', e.message));
req.end();
