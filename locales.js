(() => {
  const SF = (globalThis.SmartFiller = globalThis.SmartFiller || {});

  SF.locales = {
    NP: {
      label: 'Nepal',
      firstNames: ['Aarav', 'Sita', 'Nabin', 'Anjali', 'Rohan', 'Priya', 'Bikash', 'Sushma'],
      lastNames: ['Sharma', 'Thapa', 'Gurung', 'Shrestha', 'Karki', 'Adhikari', 'Rai'],
      phone: (digits) => `98${digits(8)}`,
      postalCode: () => '44600',
      city: 'Kathmandu',
      state: 'Bagmati',
      country: 'Nepal',
      countryCode: 'NP',
      currency: 'NPR',
      addressLine: 'New Road, Kathmandu',
      companySuffix: 'Traders',
    },
    US: {
      label: 'United States',
      firstNames: ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Jamie', 'Avery'],
      lastNames: ['Morgan', 'Reed', 'Brooks', 'Hayes', 'Bennett', 'Parker', 'Foster'],
      phone: (digits) => `20255501${digits(2)}`,
      postalCode: () => String(10000 + Math.floor(Math.random() * 89999)),
      city: 'New York',
      state: 'New York',
      country: 'United States',
      countryCode: 'US',
      currency: 'USD',
      addressLine: '123 Test Street, New York',
      companySuffix: 'LLC',
    },
    IN: {
      label: 'India',
      firstNames: ['Aarav', 'Ananya', 'Ishaan', 'Diya', 'Kabir', 'Meera', 'Arjun', 'Nisha'],
      lastNames: ['Sharma', 'Patel', 'Singh', 'Rao', 'Mehta', 'Nair', 'Kapoor'],
      phone: (digits) => `9${digits(9)}`,
      postalCode: (digits) => digits(6),
      city: 'Mumbai',
      state: 'Maharashtra',
      country: 'India',
      countryCode: 'IN',
      currency: 'INR',
      addressLine: '12 Test Road, Mumbai',
      companySuffix: 'Pvt Ltd',
    },
    UK: {
      label: 'United Kingdom',
      firstNames: ['Oliver', 'Amelia', 'George', 'Isla', 'Harry', 'Freya', 'Noah', 'Poppy'],
      lastNames: ['Smith', 'Jones', 'Taylor', 'Brown', 'Wilson', 'Davies', 'Evans'],
      phone: (digits) => `07${digits(9)}`,
      postalCode: () => 'SW1A 1AA',
      city: 'London',
      state: 'England',
      country: 'United Kingdom',
      countryCode: 'GB',
      currency: 'GBP',
      addressLine: '10 Test Street, London',
      companySuffix: 'Ltd',
    },
  };

  SF.locale = () => SF.locales[SF.settings?.locale] || SF.locales.NP;
})();
