async function testCreation() {
  const baseURL = 'http://localhost:3000/api/v1';

  console.log('🔑 Logging in...');
  try {
    const loginRes = await fetch(`${baseURL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: '01718100850',
        password: '123456',
      })
    });

    const loginData = await loginRes.json() as any;
    const token = loginData?.data?.access_token || loginData?.access_token;

    if (!token) {
      console.error('🔴 Login failed, no token:', loginData);
      return;
    }
    console.log('✅ Logged in.');

    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // Test 1: SnakeCase Payload
    console.log('\n🧪 Test 1: Creating product with snake_case category_id...');
    const snakePayload = {
      name: 'Test Snake Product',
      category_id: 80, // we created category 80 earlier
      status: 'ACTIVE',
      variants: [{
        sku: 'TEST-SNAKE-001',
        price: 75,
        quantity: 500,
        unit: 'gm',
        is_default: true,
        name: '500 gm'
      }]
    };
    try {
      const res = await fetch(`${baseURL}/products`, {
        method: 'POST',
        headers,
        body: JSON.stringify(snakePayload)
      });
      const resData = await res.json() as any;
      if (res.ok) {
        console.log('🟢 Success! Product created:', resData.data || resData);
      } else {
        console.error('🔴 Failed:', resData);
      }
    } catch (err: any) {
      console.error('🔴 Fetch error:', err.message);
    }

    // Test 2: CamelCase Payload
    console.log('\n🧪 Test 2: Creating product with camelCase categoryId...');
    const camelPayload = {
      name: 'Test Camel Product',
      categoryId: 80,
      status: 'ACTIVE',
      variants: [{
        sku: 'TEST-CAMEL-001',
        price: 75,
        quantity: 500,
        unit: 'gm',
        isDefault: true,
        name: '500 gm'
      }]
    };
    try {
      const res = await fetch(`${baseURL}/products`, {
        method: 'POST',
        headers,
        body: JSON.stringify(camelPayload)
      });
      const resData = await res.json() as any;
      if (res.ok) {
        console.log('🟢 Success! Product created:', resData.data || resData);
      } else {
        console.error('🔴 Failed:', resData);
      }
    } catch (err: any) {
      console.error('🔴 Fetch error:', err.message);
    }
  } catch (err: any) {
    console.error('🔴 Connection failed:', err.message);
  }
}

testCreation();
