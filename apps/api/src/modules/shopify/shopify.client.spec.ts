import { ShopifyClient, diagnosticarSecreto } from './shopify.client';

describe('ShopifyClient: token por client credentials', () => {
  const original = global.fetch;
  const vars = {
    SHOPIFY_SHOP: ' https://tienda.myshopify.com/ ',
    SHOPIFY_CLIENT_ID: ' abc123 \n',
    SHOPIFY_API_SECRET: ' secreto-xyz ',
    SHOPIFY_LOCATION_ID: '126871797841',
  };

  beforeEach(() => {
    Object.assign(process.env, vars);
    delete process.env.SHOPIFY_ADMIN_TOKEN;
  });
  afterEach(() => {
    global.fetch = original;
    for (const k of Object.keys(vars)) delete process.env[k];
  });

  it('pide el token con la petición exacta, lo guarda y muestra el error de Shopify sin el secreto', async () => {
    const llamadas: { url: string; init: RequestInit }[] = [];
    let respuestas = [
      new Response(
        JSON.stringify({
          error: 'invalid_client',
          error_description: 'Client authentication failed (secreto-xyz)',
        }),
        { status: 400 },
      ),
    ];
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      return respuestas.shift()!;
    }) as unknown as typeof fetch;

    const c = new ShopifyClient();
    const r = await c.probarConexion();
    expect(llamadas[0].url).toBe(
      'https://tienda.myshopify.com/admin/oauth/access_token',
    );
    expect(llamadas[0].init.method).toBe('POST');
    expect(
      (llamadas[0].init.headers as Record<string, string>)['Content-Type'],
    ).toBe('application/x-www-form-urlencoded');
    expect(llamadas[0].init.body).toBe(
      'grant_type=client_credentials&client_id=abc123&client_secret=secreto-xyz',
    );
    expect(r.token).toBe(false);
    expect(r.error).toBe(
      'Shopify no entregó el token (HTTP 400): invalid_client: Client authentication failed (***)',
    );
    expect(JSON.stringify(r)).not.toContain('secreto-xyz');
    expect(r.tokenRespuesta).toMatchObject({ http: 400, clientId: 'abc123' });

    // Con un token válido: lo guarda y no lo vuelve a pedir.
    llamadas.length = 0;
    const datos = {
      data: {
        shop: { name: 'Mouregal', myshopifyDomain: 'tienda.myshopify.com' },
        location: { name: 'Tienda', isActive: true },
      },
    };
    respuestas = [
      new Response(JSON.stringify({ access_token: 'tok', expires_in: 86399 }), {
        status: 200,
      }),
      new Response(JSON.stringify(datos), { status: 200 }),
      new Response(JSON.stringify(datos), { status: 200 }),
    ];
    const ok = await c.probarConexion();
    expect(ok).toMatchObject({
      token: true,
      tienda: 'Mouregal',
      ubicacion: 'Tienda',
      ubicacionActiva: true,
      error: null,
    });
    await c.probarConexion();
    expect(llamadas.map((l) => l.url.split('/').pop())).toEqual([
      'access_token',
      'graphql.json',
      'graphql.json',
    ]);
    expect(
      (llamadas[1].init.headers as Record<string, string>)[
        'X-Shopify-Access-Token'
      ],
    ).toBe('tok');
  });
});

describe('diagnosticarSecreto', () => {
  it('describe el secreto sin revelarlo y detecta que es el client_id', () => {
    expect(
      diagnosticarSecreto({
        SHOPIFY_API_SECRET: ' 31472349b83f ',
        SHOPIFY_CLIENT_ID: '31472349b83f',
      }),
    ).toEqual({
      variable: 'SHOPIFY_API_SECRET',
      existe: true,
      longitud: 12,
      empiezaShpss: false,
      ultimos4: '83f'.padStart(4, 'b'),
      comillasEspaciosOIgual: false,
      igualAlClientId: true,
    });
    const d = diagnosticarSecreto({ SHOPIFY_API_SECRET: '"shpss_abc=12"' });
    expect(d).toMatchObject({
      existe: true,
      empiezaShpss: false,
      comillasEspaciosOIgual: true,
      igualAlClientId: false,
    });
    expect(diagnosticarSecreto({})).toMatchObject({
      existe: false,
      longitud: 0,
      ultimos4: null,
    });
  });
});
