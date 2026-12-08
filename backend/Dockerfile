FROM php:8.3-apache

# Install ekstensi sistem yang dibutuhkan CI4, PostgreSQL, MySQL, dan GD (JPG/PNG/WEBP)
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    unzip \
    libpq-dev \
    libicu-dev \
    libpng-dev \
    libjpeg62-turbo-dev \
    libwebp-dev \
    libfreetype6-dev \
    libzip-dev \
    && docker-php-ext-configure gd --with-freetype --with-jpeg --with-webp \
    && docker-php-ext-install -j$(nproc) \
        pdo_pgsql \
        pgsql \
        mysqli \
        pdo_mysql \
        intl \
        gd \
        opcache \
        zip \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Install Composer
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

# Aktifkan mod_rewrite & arahkan DocumentRoot ke folder public/
RUN a2enmod rewrite
ENV APACHE_DOCUMENT_ROOT=/var/www/html/public
RUN sed -ri -e 's!/var/www/html!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/sites-available/*.conf \
    && sed -ri -e 's!/var/www/!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/apache2.conf /etc/apache2/conf-available/*.conf

# Tuning Apache mpm_prefork (aman untuk container 512 MB maupun 16 GB HF Spaces)
RUN { \
    echo '<IfModule mpm_prefork_module>'; \
    echo '    StartServers            2'; \
    echo '    MinSpareServers         2'; \
    echo '    MaxSpareServers         5'; \
    echo '    ServerLimit             25'; \
    echo '    MaxRequestWorkers       25'; \
    echo '    MaxConnectionsPerChild  500'; \
    echo '</IfModule>'; \
} > /etc/apache2/mods-available/mpm_prefork.conf

# Aktifkan PHP OPcache untuk mempercepat eksekusi CI4 di shared CPU
RUN { \
    echo 'opcache.enable=1'; \
    echo 'opcache.memory_consumption=64'; \
    echo 'opcache.interned_strings_buffer=8'; \
    echo 'opcache.max_accelerated_files=4000'; \
    echo 'opcache.validate_timestamps=0'; \
    echo 'upload_max_filesize=5M'; \
    echo 'post_max_size=6M'; \
} > /usr/local/etc/php/conf.d/production.ini

WORKDIR /var/www/html

# Install dependency composer terlebih dahulu untuk memanfaatkan cache Docker
COPY composer.json composer.lock ./
RUN composer install --no-dev --no-interaction --optimize-autoloader --no-scripts

# Salin source code backend
COPY . .

# Pastikan folder writable, uploads, dan runtime Apache kompatibel dengan non-root (Hugging Face Spaces UID 1000)
RUN sed -i 's/80/7860/g' /etc/apache2/ports.conf /etc/apache2/sites-available/000-default.conf \
    && mkdir -p writable/cache writable/logs writable/session writable/uploads public/uploads/candidates /var/run/apache2 /var/lock/apache2 \
    && chown -R www-data:www-data writable public/uploads \
    && chmod -R a+rwx writable public/uploads /var/run/apache2 /var/log/apache2 /var/lock/apache2 \
    && chmod 666 /etc/apache2/ports.conf /etc/apache2/sites-available/000-default.conf

EXPOSE 7860

# Default port 7860 (Hugging Face Spaces), otomatis menyesuaikan jika $PORT berbeda
CMD ["/bin/sh", "-c", "TARGET_PORT=${PORT:-7860}; if [ \"$TARGET_PORT\" != \"7860\" ]; then sed -i \"s/7860/${TARGET_PORT}/g\" /etc/apache2/ports.conf /etc/apache2/sites-available/000-default.conf; fi; exec apache2-foreground"]
