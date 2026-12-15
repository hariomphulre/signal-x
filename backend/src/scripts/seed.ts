import 'dotenv/config';
import pool from '../config/db';

const seed = async (): Promise<void> => {
  const client = await pool.connect();
  try {
    console.log('🌱 Seeding database...\n');

    // ── 1. Vehicles ───────────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO vehicle_rc_details (registration_number, owner_name, vehicle_type, make, model, year, color, fuel_type, chassis_number, engine_number, rc_status)
      VALUES
        ('DL-01-AB-1234', 'Rahul Sharma',   'Car',   'Maruti',     'Swift',   2020, 'White',  'Petrol', 'MA3EJKD1S00112233', 'K12MN445566', 'Active'),
        ('MH-12-CD-5678', 'Priya Mehta',    'Bike',  'Honda',      'Activa',  2021, 'Red',    'Petrol', 'ME4JF502AMK778899', 'JF50E889900', 'Active'),
        ('KA-03-EF-9012', 'Arun Kumar',     'Truck', 'Tata',       '407',     2019, 'Blue',   'Diesel', 'MAT455011K9B33445', '497SP271122', 'Active'),
        ('TN-07-GH-3456', 'Sunita Rao',     'Bus',   'Ashok',      'Viking',  2018, 'Yellow', 'Diesel', 'MB1PBEJC8JA667788', 'H6E3S998877', 'Active'),
        ('GJ-05-IJ-7890', 'Vikram Singh',   'Auto',  'Bajaj',      'RE',      2022, 'Green',  'CNG',    'MD2A44AZ3NWC55443', 'AZZWND33221', 'Active'),
        ('UP-32-KL-2345', 'Deepak Verma',   'Car',   'Hyundai',    'i20',     2021, 'Silver', 'Petrol', 'MALBM51BLMM223344', 'G4LA998811',  'Active'),
        ('RJ-14-MN-6789', 'Kavita Joshi',   'Bike',  'Yamaha',     'FZ',      2020, 'Black',  'Petrol', 'ME1RG5251L0998877', 'G3M5E776655', 'Active'),
        ('MP-09-OP-1234', 'Suresh Patel',   'Car',   'Toyota',     'Innova',  2019, 'White',  'Diesel', 'MBJ11JV4007554433', '2GD1122334',  'Active'),
        ('PB-10-QR-5678', 'Anjali Gupta',   'Bike',  'TVS',        'Apache',  2022, 'Orange', 'Petrol', 'MD634BE45N2112233', 'BE4GN223344', 'Suspended'),
        ('HR-26-ST-9012', 'Manish Yadav',   'Truck', 'Mahindra',   'Blazo',   2020, 'Grey',   'Diesel', 'MA1VB21BBL2665544', 'V21B667788',  'Active')
      ON CONFLICT (registration_number) DO NOTHING;
    `);
    console.log('✅ Seeded vehicle_rc_details (10 vehicles)');

    // ── 2. Vehicle Logs ───────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO vehicle_logs
        (license_no, vehicle_type, location, speed, helmet_status, red_light_cross, tripling, detected_at)
      VALUES
        ('DL-01-AB-1234', 'Car',   'MG Road Junction',       65,  NULL,  FALSE, FALSE, NOW() - INTERVAL  '1 hour'),
        ('MH-12-CD-5678', 'Bike',  'Connaught Place',         45,  FALSE, TRUE,  FALSE, NOW() - INTERVAL  '2 hours'),
        ('KA-03-EF-9012', 'Truck', 'NH-8 Toll Plaza',         80,  NULL,  FALSE, FALSE, NOW() - INTERVAL  '3 hours'),
        ('TN-07-GH-3456', 'Bus',   'Airport Road',            55,  NULL,  TRUE,  FALSE, NOW() - INTERVAL  '4 hours'),
        ('GJ-05-IJ-7890', 'Auto',  'Railway Station Chowk',   30,  NULL,  FALSE, FALSE, NOW() - INTERVAL  '5 hours'),
        ('UP-32-KL-2345', 'Car',   'Civil Lines',             72,  NULL,  FALSE, FALSE, NOW() - INTERVAL  '6 hours'),
        ('RJ-14-MN-6789', 'Bike',  'Sadar Bazaar',            40,  TRUE,  FALSE, TRUE,  NOW() - INTERVAL  '7 hours'),
        ('MP-09-OP-1234', 'Car',   'MG Road Junction',        90,  NULL,  FALSE, FALSE, NOW() - INTERVAL  '8 hours'),
        ('PB-10-QR-5678', 'Bike',  'Bus Stand',               35,  FALSE, FALSE, TRUE,  NOW() - INTERVAL  '9 hours'),
        ('HR-26-ST-9012', 'Truck', 'Industrial Area Gate 4', 100,  NULL,  TRUE,  FALSE, NOW() - INTERVAL '10 hours'),
        ('DL-01-AB-1234', 'Car',   'Rajpath',                 50,  NULL,  FALSE, FALSE, NOW() - INTERVAL '11 hours'),
        ('MH-12-CD-5678', 'Bike',  'Lajpat Nagar',            20,  TRUE,  FALSE, FALSE, NOW() - INTERVAL '12 hours'),
        ('RJ-14-MN-6789', 'Bike',  'Nehru Place',             25,  FALSE, FALSE, FALSE, NOW() - INTERVAL '13 hours'),
        ('KA-03-EF-9012', 'Truck', 'Gurgaon Toll',            95,  NULL,  FALSE, FALSE, NOW() - INTERVAL '14 hours'),
        ('GJ-05-IJ-7890', 'Auto',  'Karol Bagh',              15,  NULL,  FALSE, FALSE, NOW() - INTERVAL '15 hours');
    `);
    console.log('✅ Seeded vehicle_logs (15 records)');

    // ── 3. Challans ───────────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO vehicle_challan_details
        (registration_number, challan_number, violation_type, violation_description, fine_amount, penalty_amount,
         penalty_points, challan_status, location, signal_code, officer_name, captured_speed,
         vehicle_image_path, license_plate_path, issue_date, due_date, payment_date, payment_mode, created_at)
      VALUES
        ('DL-01-AB-1234','CH24A9K001','Over Speeding',       'Detected at 82 km/h in 60 km/h zone',             2000, 0,   3, 'pending',  'MG Road Junction',       'KABN5', 'Insp. Ravi Kumar',  82, '/uploads/all_vehicle_detected_img/car_1.jpg',   '/uploads/all_license_plate_img/license_plate_2.jpg',  CURRENT_DATE-5,  CURRENT_DATE+10, NULL, NULL, NOW()-INTERVAL '5 days'),
        ('DL-01-AB-1234','CH24B8M011','Red Light Violation', 'Crossed stop line 2.4s after red signal',         1000, 450, 2, 'pending',  'Connaught Place',        'DLCP1', 'Insp. Priya Singh', 48, '/uploads/all_vehicle_detected_img/car_10.jpg',  '/uploads/all_license_plate_img/license_plate_4.jpg',  CURRENT_DATE-19, CURRENT_DATE-4,  NULL, NULL, NOW()-INTERVAL '19 days'),
        ('DL-01-AB-1234','CH24C7P012','Over Speeding',       'Detected at 76 km/h near Rajpath stretch',        2000, 0,   3, 'received', 'Rajpath',                'DLRP2', 'Insp. Ravi Kumar',  76, '/uploads/all_vehicle_detected_img/car_17.jpg',  '/uploads/all_license_plate_img/license_plate_11.jpg', CURRENT_DATE-28, CURRENT_DATE-13, NOW()-INTERVAL '15 days', 'UPI', NOW()-INTERVAL '28 days'),
        ('MH-12-CD-5678','CH24D6N002','No Helmet',            'Rider detected without protective helmet',         500, 0,   1, 'received', 'Connaught Place',        'DLCP1', 'Insp. Priya Singh', 45, '/uploads/all_vehicle_detected_img/bike_37.jpg', '/uploads/all_license_plate_img/license_plate_13.jpg', CURRENT_DATE-10, CURRENT_DATE+5,  NOW()-INTERVAL '2 days',  'UPI', NOW()-INTERVAL '10 days'),
        ('MH-12-CD-5678','CH24E5R013','Red Light Violation', 'Jumped red signal at Bandra intersection',        1000, 550, 2, 'pending',  'Bandra West',            'MMB2',  'Insp. Rohit Deshmukh', 52, '/uploads/all_vehicle_detected_img/bike_42.jpg', '/uploads/all_license_plate_img/license_plate_14.jpg', CURRENT_DATE-21, CURRENT_DATE-6,  NULL, NULL, NOW()-INTERVAL '21 days'),
        ('KA-03-EF-9012','CH24F4T003','Red Light Violation', 'Heavy vehicle red signal breach at toll lane',    1000, 0,   2, 'pending',  'NH-8 Toll Plaza',        'KABN2', 'Insp. Suresh Nair', 58, '/uploads/all_vehicle_detected_img/bus_62.jpg',  '/uploads/all_license_plate_img/license_plate_15.jpg', CURRENT_DATE-3,  CURRENT_DATE+12, NULL, NULL, NOW()-INTERVAL '3 days'),
        ('TN-07-GH-3456','CH24G3W004','Over Speeding',       'Bus exceeded highway corridor speed limit',       2000, 500, 3, 'rejected', 'Airport Road',           'KABN3', 'Insp. Mohan Das',   79, '/uploads/all_vehicle_detected_img/bus_74.jpg',  '/uploads/all_license_plate_img/license_plate_18.jpg', CURRENT_DATE-15, CURRENT_DATE-5,  NULL, NULL, NOW()-INTERVAL '15 days'),
        ('RJ-14-MN-6789','CH24H2Y005','Triple Riding',       'Three passengers detected on two-wheeler',        1000, 0,   2, 'pending',  'Sadar Bazaar',           'KABN6', 'Insp. Amit Yadav',  40, '/uploads/all_vehicle_detected_img/bike_59.jpg', '/uploads/all_license_plate_img/license_plate_20.jpg', CURRENT_DATE-1,  CURRENT_DATE+14, NULL, NULL, NOW()-INTERVAL '1 day'),
        ('RJ-14-MN-6789','CH24J9L014','No Helmet',            'Pillion and rider without helmet',               500, 275, 1, 'pending',  'Nehru Place',            'AAG1',  'Insp. Amit Yadav',  38, '/uploads/all_vehicle_detected_img/bike_69.jpg', '/uploads/all_license_plate_img/license_plate_23.jpg', CURRENT_DATE-18, CURRENT_DATE-3,  NULL, NULL, NOW()-INTERVAL '18 days'),
        ('MP-09-OP-1234','CH24K8V006','Over Speeding',       'Detected at 90 km/h on arterial corridor',        2000, 0,   3, 'received', 'MG Road Junction',       'KEK3',  'Insp. Ravi Kumar',  90, '/uploads/all_vehicle_detected_img/car_100.jpg', '/uploads/all_license_plate_img/license_plate_32.jpg', CURRENT_DATE-25, CURRENT_DATE-10, NOW()-INTERVAL '5 days',  'Cash', NOW()-INTERVAL '25 days'),
        ('PB-10-QR-5678','CH24L7Q007','No Helmet',            'Helmet violation captured on ANPR camera',         500, 0,   1, 'pending',  'Bus Stand',              'GAA2',  'Insp. Asha Verma',  35, '/uploads/all_vehicle_detected_img/bike_72.jpg', '/uploads/all_license_plate_img/license_plate_38.jpg', CURRENT_DATE-2,  CURRENT_DATE+13, NULL, NULL, NOW()-INTERVAL '2 days'),
        ('HR-26-ST-9012','CH24M6Z008','Red Light Violation', 'Red light jump with late settlement fee',         1000, 250, 2, 'received', 'Industrial Area Gate 4', 'KABN8', 'Insp. Ramu Sharma', 62, '/uploads/all_vehicle_detected_img/bus_82.jpg',  '/uploads/all_license_plate_img/license_plate_43.jpg', CURRENT_DATE-12, CURRENT_DATE-8,  NOW()-INTERVAL '1 day',   'Card', NOW()-INTERVAL '12 days'),
        ('GJ-05-IJ-7890','CH24N5X009','Over Speeding',       'Commercial auto exceeded urban speed limit',      2000, 700, 3, 'pending',  'Railway Station Chowk',  'GAB10', 'Insp. Priya Singh', 68, '/uploads/all_vehicle_detected_img/car_104.jpg', '/uploads/all_license_plate_img/license_plate_49.jpg', CURRENT_DATE-20, CURRENT_DATE-5,  NULL, NULL, NOW()-INTERVAL '20 days'),
        ('UP-32-KL-2345','CH24P4J010','Red Light Violation', 'Contested signal timing camera mismatch',         1000, 0,   2, 'rejected', 'Civil Lines',            'KABN4', 'Insp. Deepak Roy',  51, '/uploads/all_vehicle_detected_img/car_125.jpg', '/uploads/all_license_plate_img/license_plate_50.jpg', CURRENT_DATE-8,  CURRENT_DATE-3,  NULL, NULL, NOW()-INTERVAL '8 days')
      ON CONFLICT (challan_number) DO NOTHING;
    `);
    console.log('✅ Seeded vehicle_challan_details (14 records)');

    // ── 4. Accidents ──────────────────────────────────────────────────────────
    const { rows: accRows } = await client.query<{ accident_id: string }>(`
      INSERT INTO accidents (accident_id, location, description, severity, has_recording, occurred_at)
      VALUES
        ('accident_1_1771581117', 'MG Road Junction',      '2-vehicle high severity collision. Multiple injuries reported. Emergency services dispatched.',  'high',   TRUE,  NOW()-INTERVAL  '2 days'),
        ('accident_2_1771596629', 'NH-8 Toll Plaza',       'Minor rear-end collision. No injuries. Traffic briefly disrupted.',                              'low',    FALSE, NOW()-INTERVAL  '4 days'),
        ('accident_3_1771596642', 'Airport Road',          'Medium severity collision between bus and car. One hospitalization reported.',                   'medium', TRUE,  NOW()-INTERVAL  '6 days'),
        ('accident_4_1771648024', 'Sadar Bazaar',          'Bike skid accident. Rider injured. Single vehicle involved.',                                    'medium', TRUE,  NOW()-INTERVAL  '8 days'),
        ('accident_5_1771648048', 'Industrial Area Gate 4','Fire detected in truck cabin. Fire brigade deployed immediately. No casualties.',                'high',   TRUE,  NOW()-INTERVAL '10 days')
      RETURNING accident_id;
    `);
    const [a1, a2, a3, a4, a5] = accRows.map((r) => r.accident_id);
    console.log('✅ Seeded accidents (5 records)');

    // ── 5. Accident Vehicles ──────────────────────────────────────────────────
    await client.query(`
      INSERT INTO accident_vehicles (accident_id, license_no, vehicle_type, speed)
      VALUES
        ($1, 'DL-01-AB-1234', 'Car',   65),
        ($1, 'UP-32-KL-2345', 'Car',   58),
        ($2, 'KA-03-EF-9012', 'Truck', 70),
        ($3, 'TN-07-GH-3456', 'Bus',   55),
        ($3, 'MP-09-OP-1234', 'Car',   48),
        ($4, 'RJ-14-MN-6789', 'Bike',  40),
        ($5, 'HR-26-ST-9012', 'Truck', 80);
    `, [a1, a2, a3, a4, a5]);
    console.log('✅ Seeded accident_vehicles (7 records)');

    // ── 6. Vehicle Images ─────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO vehicle_images (log_id, license_no, vehicle_type, image_path, license_plate_path, captured_at)
      VALUES
        (1,  'DL-01-AB-1234', 'Car',   '/local_data/all_vehicle_detected_img/vehicle_1.jpg',  '/local_data/all_license_plate_img/license_plate_1.jpg',  NOW()-INTERVAL  '1 hour'),
        (2,  'MH-12-CD-5678', 'Bike',  '/local_data/all_vehicle_detected_img/vehicle_2.jpg',  '/local_data/all_license_plate_img/license_plate_2.jpg',  NOW()-INTERVAL  '2 hours'),
        (3,  'KA-03-EF-9012', 'Truck', '/local_data/all_vehicle_detected_img/vehicle_3.jpg',  '/local_data/all_license_plate_img/license_plate_3.jpg',  NOW()-INTERVAL  '3 hours'),
        (4,  'TN-07-GH-3456', 'Bus',   '/local_data/all_vehicle_detected_img/vehicle_4.jpg',  '/local_data/all_license_plate_img/license_plate_4.jpg',  NOW()-INTERVAL  '4 hours'),
        (5,  'GJ-05-IJ-7890', 'Auto',  '/local_data/all_vehicle_detected_img/vehicle_5.jpg',  '/local_data/all_license_plate_img/license_plate_5.jpg',  NOW()-INTERVAL  '5 hours'),
        (6,  'UP-32-KL-2345', 'Car',   '/local_data/all_vehicle_detected_img/vehicle_6.jpg',  '/local_data/all_license_plate_img/license_plate_6.jpg',  NOW()-INTERVAL  '6 hours'),
        (7,  'RJ-14-MN-6789', 'Bike',  '/local_data/all_vehicle_detected_img/vehicle_7.jpg',  '/local_data/all_license_plate_img/license_plate_7.jpg',  NOW()-INTERVAL  '7 hours'),
        (8,  'MP-09-OP-1234', 'Car',   '/local_data/all_vehicle_detected_img/vehicle_8.jpg',  '/local_data/all_license_plate_img/license_plate_8.jpg',  NOW()-INTERVAL  '8 hours'),
        (9,  'PB-10-QR-5678', 'Bike',  '/local_data/all_vehicle_detected_img/vehicle_9.jpg',  '/local_data/all_license_plate_img/license_plate_9.jpg',  NOW()-INTERVAL  '9 hours'),
        (10, 'HR-26-ST-9012', 'Truck', '/local_data/all_vehicle_detected_img/vehicle_10.jpg', '/local_data/all_license_plate_img/license_plate_10.jpg', NOW()-INTERVAL '10 hours');
    `);
    console.log('✅ Seeded vehicle_images (10 records)');

    // ── 7. Accident Media ─────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO accident_media (accident_id, location, media_type, file_path, duration, severity, recorded_at)
      VALUES
        ($1, 'MG Road Junction',      'video', '/recordings/accident_1.mp4',       '60s',  'high',   NOW()-INTERVAL  '2 days'),
        ($1, 'MG Road Junction',      'image', '/recordings/accident_1_scene.jpg',  NULL,   'high',   NOW()-INTERVAL  '2 days'),
        ($2, 'NH-8 Toll Plaza',       'image', '/recordings/accident_2.jpg',        NULL,   'low',    NOW()-INTERVAL  '4 days'),
        ($3, 'Airport Road',          'video', '/recordings/accident_3.mp4',        '45s',  'medium', NOW()-INTERVAL  '6 days'),
        ($4, 'Sadar Bazaar',          'video', '/recordings/accident_4.mp4',        '30s',  'medium', NOW()-INTERVAL  '8 days'),
        ($5, 'Industrial Area Gate 4','video', '/recordings/accident_5_fire.mp4',   '120s', 'high',   NOW()-INTERVAL '10 days');
    `, [a1, a2, a3, a4, a5]);
    console.log('✅ Seeded accident_media (6 records)');

    console.log('\n🎉 All seeding complete!\n');
  } catch (err) {
    console.error('❌ Seed failed:', (err as Error).message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
};

seed();