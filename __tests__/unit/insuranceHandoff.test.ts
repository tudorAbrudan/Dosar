import {
  buildCompanyOwner,
  buildPersonOwner,
  buildVehicleHandoff,
  canHandOff,
  missingFields,
  missingOwnerFields,
  ownerFields,
  parseWhole,
  sendRcaHandoff,
  vehicleFields,
} from '@/services/insuranceHandoff';
import type { Document, DocumentType, Person } from '@/types';
import readings from '../fixtures/mlkit/readings.json';

const doc = (type: DocumentType, over: Partial<Document> = {}): Document =>
  ({ id: type, type, main_orientation_locked: false, ...over }) as Document;

const TALON = doc('talon', {
  metadata: {
    plate: 'CJ 10 ABC',
    vin: 'wby7x41030s107983',
    marca: 'BMW',
    model: 'X1',
    category: 'M1',
    combustibil: 'MOTORINĂ',
    cilindree_cm3: '1.995 cm³',
    putere_kw: '110,3',
    an_fabricatie: '2020',
    masa_max_kg: '2100 kg',
    nr_locuri: '5',
    culoare: 'Gri',
  },
  ocr_text: 'SECRET_OCR',
  note: 'SECRET_NOTE',
  private_notes: 'SECRET_PRIVATE',
});
const PERSON: Person = {
  id: 'p1',
  name: 'Ion Popescu',
  phone: '0722 123 456',
  email: 'ion@example.com',
  createdAt: '2026-01-01',
};
const BULETIN = doc('buletin', {
  issue_date: '2023-12-19',
  metadata: {
    series: 'cj 101729',
    cnp: '1900101400012',
    surname: 'POPESCU',
    given_names: 'ION',
    address: 'Jud. CJ Mun. Cluj-Napoca\nStr. Exemplu nr. 5',
    issuer: 'SPCLEP Cluj',
    place_of_birth: 'SECRET_BIRTH',
  },
  private_notes: 'SECRET_PRIVATE',
});

describe('buildVehicleHandoff', () => {
  it('ia datele din talon, cu numerele curățate', () => {
    expect(buildVehicleHandoff([TALON], undefined, 84000)).toEqual({
      vehicle: {
        licensePlate: 'CJ 10 ABC',
        vin: 'WBY7X41030S107983',
        brand: 'BMW',
        model: 'X1',
        category: 'M1',
        fuel: 'MOTORINĂ',
        engineDisplacement: 1995,
        enginePower: 110,
        yearOfConstruction: 2020,
        totalWeight: 2100,
        seats: 5,
      },
      mileage: 84000,
    });
  });

  it('seria CIV și prima înmatriculare, din fișă', () => {
    const talon = doc('talon', {
      metadata: { plate: 'CJ10ABC', data_prima_inmatriculare: '15.03.2016' },
    });
    const civ = doc('carte_auto', { metadata: { serie_civ: 'k123456' } });
    expect(buildVehicleHandoff([talon, civ], undefined, undefined).vehicle).toEqual({
      licensePlate: 'CJ10ABC',
      civSeries: 'K123456',
      firstRegistration: '2016-03-15',
    });
  });

  it('o serie CIV sau o dată imposibilă nu pleacă', () => {
    const talon = doc('talon', {
      metadata: {
        plate: 'CJ10ABC',
        serie_civ: 'C01234567J',
        data_prima_inmatriculare: '31.02.2016',
      },
    });
    expect(buildVehicleHandoff([talon], undefined, undefined).vehicle).toEqual({
      licensePlate: 'CJ10ABC',
    });
  });

  it('o serie de șasiu imposibilă nu pleacă tăiată: apare la „nu le avem"', () => {
    const talon = doc('talon', { metadata: { plate: 'B 00 TST', vin: 'WVWZZZ1JZ3W3867521' } });
    const data = buildVehicleHandoff([talon], undefined, undefined);
    expect(data.vehicle).toEqual({ licensePlate: 'B 00 TST' });
    expect(missingFields(data).map(f => f.label)).toContain('Serie de șasiu (VIN)');
  });

  it('talon salvat înainte: rubricile lipsă vin din textul lui, iar masa greșită (G) se corectează', () => {
    const talon = doc('talon', {
      metadata: { plate: 'CJ10ABC', vin: 'WV2ZZZ7HZKHOI2O45', masa_max_kg: '1490' },
      ocr_text: 'B 15.03.2016 I.1 20.04.2021\nF.1 1875 G 1490\nY K123456\nC.2.1 SECRET',
    });
    const data = buildVehicleHandoff([talon], undefined, undefined);
    expect(data.vehicle).toEqual({
      licensePlate: 'CJ10ABC',
      vin: 'WV2ZZZ7HZKH012045',
      totalWeight: 1875,
      civSeries: 'K123456',
      firstRegistration: '2016-03-15',
      yearOfConstruction: 2016,
    });
    expect(JSON.stringify(data)).not.toContain('SECRET');
  });

  it('spune ce lipsește și de unde se ia; cu toate datele, nimic', () => {
    const labels = (data: Parameters<typeof missingFields>[0]) =>
      missingFields(data).map(f => f.label);
    expect(labels({ vehicle: { licensePlate: 'CJ10ABC' } })).toEqual([
      'Serie de șasiu (VIN)',
      'Masă maximă',
      'Serie CIV',
      'Prima înmatriculare',
      'Expirare ITP',
      'Expirare RCA actual',
      'Kilometraj',
    ]);
    expect(
      labels({
        vehicle: {
          vin: 'WV2ZZZ7HZKH012045',
          totalWeight: 1875,
          civSeries: 'K123456',
          firstRegistration: '2016-03-15',
          itpExpiresOn: '2027-05-01',
        },
        policyEndsOn: '2027-01-01',
        mileage: 84000,
      })
    ).toEqual([]);
  });

  it('completează din CIV doar ce lipsește din talon', () => {
    const talon = doc('talon', { metadata: { plate: 'B 1 ABC', marca: 'DACIA', vin: '' } });
    const civ = doc('carte_auto', { metadata: { vin: 'UU1XXXXXXXXXXXXXX', marca: 'ALTA' } });
    const { vehicle } = buildVehicleHandoff([civ, talon], undefined, undefined);
    expect(vehicle).toEqual({ licensePlate: 'B 1 ABC', brand: 'DACIA', vin: 'UU1XXXXXXXXXXXXXX' });
  });

  it('ia expirarea celei mai noi polițe și numărul mașinii când nu există talon', () => {
    const data = buildVehicleHandoff(
      [
        doc('rca', { id: 'a', expiry_date: '2025-12-20' }),
        doc('rca', { id: 'b', expiry_date: '2026-12-20', metadata: { plate: 'XX' } }),
      ],
      'CJ10ABC',
      undefined
    );
    expect(data).toEqual({ vehicle: { licensePlate: 'CJ10ABC' }, policyEndsOn: '2026-12-20' });
  });

  it('nu trimite o dată ITP citită automat și neconfirmată', () => {
    const unconfirmed = doc('talon', {
      expiry_date: '2027-01-01',
      metadata: { plate: 'CJ10ABC', itp_needs_review: '1' },
    });
    expect(buildVehicleHandoff([unconfirmed], undefined, undefined).vehicle.itpExpiresOn).toBe(
      undefined
    );
    const itp = doc('itp', { expiry_date: '2027-05-01' });
    expect(buildVehicleHandoff([itp], 'CJ10ABC', undefined).vehicle.itpExpiresOn).toBe(
      '2027-05-01'
    );
  });

  it('fără număr și fără VIN nu e nimic de trimis', () => {
    expect(canHandOff(buildVehicleHandoff([], undefined, 5))).toBe(false);
    expect(canHandOff(buildVehicleHandoff([TALON], undefined, undefined))).toBe(true);
  });

  it.each([
    ['1498', 1498],
    ['1.498', 1498],
    ['1 498 cm3', 1498],
    ['85,5', 86],
    ['1.498,00 cm³', 1498],
    ['2.100,00 kg', 2100],
    ['1,498.6', 1499],
    ['1.2.3', undefined],
    ['12.345.678', undefined],
    ['-', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('parseWhole(%s) = %s', (text, expected) => expect(parseWhole(text)).toBe(expected));
});

describe('proprietarul', () => {
  it('persoana, din buletin și fișa ei', () => {
    expect(buildPersonOwner(PERSON, [BULETIN])).toEqual({
      type: 'person',
      lastName: 'POPESCU',
      firstName: 'ION',
      cnp: '1900101400012',
      idSeries: 'CJ',
      idNumber: '101729',
      idIssuedBy: 'SPCLEP Cluj',
      idIssuedOn: '2023-12-19',
      address: 'Jud. CJ Mun. Cluj-Napoca Str. Exemplu nr. 5',
      phone: '0722 123 456',
      email: 'ion@example.com',
    });
  });

  it('doar cu permis: numele și CNP-ul, fără seria permisului ca act de identitate', () => {
    const permis = doc('permis_auto', {
      issue_date: '2020-01-01',
      metadata: { series: 'CJ 123456', surname: 'POPESCU', cnp: '1900101400012' },
    });
    const owner = buildPersonOwner(PERSON, [permis])!;
    expect(owner.lastName).toBe('POPESCU');
    expect(owner.idNumber).toBeUndefined();
    expect(owner.idIssuedOn).toBeUndefined();
  });

  it('buletin citit de o versiune veche: golurile și adresa greșită vin din textul lui', () => {
    // Exact ce salva 3.20.0 din acest buletin: fără nume și emitent, cu eticheta drept adresă.
    const old = doc('buletin', {
      issue_date: '2021-07-07',
      ocr_text: readings.buletin.text,
      metadata: { cnp: '1850928120009', series: 'CJ 123456', address: '/Adresse/Address' },
    });
    const owner = buildPersonOwner(PERSON, [old])!;
    expect(owner).toEqual({
      type: 'person',
      lastName: 'POPESCU',
      firstName: 'ION ANDREI',
      cnp: '1850928120009',
      idSeries: 'CJ',
      idNumber: '123456',
      idIssuedBy: 'SPCLEP Cluj-Napoca',
      idIssuedOn: '2021-07-07',
      address: 'Jud.CJ Mun.Cluj-Napoca, Str.Exemplu nr.15 bl.A ap.10',
      phone: '0722 123 456',
      email: 'ion@example.com',
    });
    expect(missingOwnerFields(owner).map(f => f.label)).toEqual(['Data obținerii permisului']);
  });

  it('ce a corectat omul în fișă rămâne; doar o bucată din adresă se întregește', () => {
    const address = (value: string) =>
      buildPersonOwner(PERSON, [
        doc('buletin', {
          ocr_text: readings.buletin.text,
          metadata: { surname: 'IONESCU', address: value },
        }),
      ])!;
    expect(address('Str. Nouă nr. 1, Turda')).toMatchObject({
      lastName: 'IONESCU',
      address: 'Str. Nouă nr. 1, Turda',
    });
    expect(address('Str. Exemplu nr.15').address).toContain('Cluj-Napoca');
  });

  it('data permisului e cea din rubrica 10, nu data cardului; numele lipsă vine din permis', () => {
    const permis = doc('permis_auto', {
      issue_date: '2020-03-15',
      metadata: { surname: 'POPESCU', given_names: 'ION', obtained_on: '10.06.2004' },
    });
    const buletin = doc('buletin', { metadata: { cnp: '1850928120009' } });
    expect(buildPersonOwner(PERSON, [permis, buletin])).toMatchObject({
      lastName: 'POPESCU',
      firstName: 'ION',
      licenseObtainedOn: '2004-06-10',
    });
    const front = { ...permis, metadata: { surname: 'POPESCU' } };
    expect(buildPersonOwner(PERSON, [front])!.licenseObtainedOn).toBeUndefined();
  });

  it('un CNP cu cifra de control greșită nu pleacă: asigra.ro l-ar arunca fără să spună', () => {
    const ci = { ...BULETIN, metadata: { ...BULETIN.metadata, cnp: '1850928120008' } };
    const owner = buildPersonOwner(PERSON, [ci])!;
    expect(owner.cnp).toBeUndefined();
    expect(missingOwnerFields(owner).map(f => f.label)).toContain('CNP');
  });

  it('buletinul în vigoare, nu cel expirat', () => {
    const old = { ...BULETIN, id: 'vechi', expiry_date: '2020-01-01' };
    const valid = doc('buletin', {
      expiry_date: '2031-01-01',
      metadata: { surname: 'POPESCU', series: 'CJ 654321' },
    });
    expect(buildPersonOwner(PERSON, [old, valid])!.idNumber).toBe('654321');
  });

  it('spune ce lipsește la persoană; la firmă nu, datele le găsește asigra.ro după CUI', () => {
    expect(missingOwnerFields({ type: 'person', cnp: '1850928120009' }).map(f => f.label)).toEqual([
      'Nume și prenume',
      'Serie și număr act',
      'Eliberat de',
      'Eliberat la',
      'Adresă',
      'Data obținerii permisului',
      'Telefon',
      'Email',
    ]);
    expect(missingOwnerFields({ type: 'company', cui: 'RO123' })).toEqual([]);
  });

  it('o dată imposibilă (OCR) nu pleacă', () => {
    const ci = { ...BULETIN, issue_date: '2023-02-30' };
    expect(buildPersonOwner(PERSON, [ci])!.idIssuedOn).toBeUndefined();
  });

  it('fără act sau fără CUI nu se poate alege', () => {
    expect(buildPersonOwner(PERSON, [])).toBeNull();
    expect(buildCompanyOwner({ id: 'c', name: 'X SRL', createdAt: '' })).toBeNull();
    expect(
      buildCompanyOwner({
        id: 'c',
        name: 'X SRL',
        cui: 'RO123',
        reg_com: 'J12/1/2020',
        createdAt: '',
      })
    ).toEqual({
      type: 'company',
      businessName: 'X SRL',
      cui: 'RO123',
      registryNumber: 'J12/1/2020',
    });
  });
});

describe('ce pleacă', () => {
  const data = buildVehicleHandoff([TALON], undefined, 84000);
  const PERMIS = doc('permis_auto', {
    metadata: { obtained_on: '10.06.2010', series: 'SECRET_PERMIS' },
    ocr_text: 'SECRET_OCR',
  });
  const owner = buildPersonOwner(PERSON, [BULETIN, PERMIS]);
  const TOKEN = 'a'.repeat(40);
  const reply = (status: number, body: unknown) =>
    (global.fetch = jest.fn(async () => ({ status, json: async () => body })) as never);
  const sent = () => {
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    return { url: url as string, init: init as RequestInit };
  };

  it('niciun câmp privat, nici din OCR; ecranul arată fiecare valoare trimisă', async () => {
    reply(201, { url: `https://asigra.ro/din-dosar/${TOKEN}` });
    await sendRcaHandoff(data, owner, 'vehicul');
    const body = String(sent().init.body);
    expect(body).not.toMatch(/SECRET|Gri/);

    const shown = [...vehicleFields(data), ...ownerFields(owner!)].map(f => f.value).join('|');
    const values = [...Object.values(data.vehicle), data.mileage, ...Object.values(owner!)];
    for (const v of values.filter(v => v !== 'person')) {
      expect(shown).toContain(
        /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v).split('-').reverse().join('.') : String(v)
      );
    }
  });

  it('fără proprietar ales nu pleacă nimic despre vreo persoană', async () => {
    reply(201, { url: `https://asigra.ro/din-dosar/${TOKEN}` });
    await sendRcaHandoff(data, null, 'home');
    const body = JSON.parse(String(sent().init.body));
    expect(Object.keys(body).sort()).toEqual(['mileage', 'vehicle', 'version']);
  });

  it('datele merg în corp, nu în URL; linkul are doar tokenul și sursa', async () => {
    reply(201, { url: `https://asigra.ro/din-dosar/${TOKEN}` });
    const url = await sendRcaHandoff(data, owner, 'notificare');
    expect(sent().url).toBe('https://asigra.ro/api/handoff/dosar');
    expect(sent().init).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(url).toBe(
      `https://asigra.ro/din-dosar/${TOKEN}?utm_source=dosar&utm_medium=app&utm_campaign=rca&utm_content=notificare`
    );
  });

  it.each([
    ['alt domeniu', `https://evil.example/din-dosar/${TOKEN}`],
    ['domeniu lipit', `https://asigra.ro.evil.example/din-dosar/${TOKEN}`],
    ['altă cale', `https://asigra.ro/din-dosar/${TOKEN}/../x`],
    ['schemă', 'javascript:alert(1)'],
    ['lipsă', undefined],
  ])('refuză un link neașteptat: %s', async (_name, url) => {
    reply(201, { url });
    await expect(sendRcaHandoff(data, null, 'home')).rejects.toThrow('Răspuns neașteptat');
  });

  it('renunțarea oprește cererea', async () => {
    global.fetch = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) =>
          init.signal!.addEventListener('abort', () => reject(new Error('Aborted')))
        )
    ) as never;
    const controller = new AbortController();
    const pending = sendRcaHandoff(data, owner, 'home', controller);
    controller.abort();
    await expect(pending).rejects.toThrow('Aborted');
  });

  it('o eroare de server nu repetă datele în mesaj', async () => {
    reply(422, {});
    await expect(sendRcaHandoff(data, owner, 'home')).rejects.toThrow(
      /^asigra\.ro a răspuns cu 422$/
    );
  });
});
